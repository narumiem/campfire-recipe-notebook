#!/usr/bin/env python3
"""Read an independently configured Airtable base into a private local preview.
The public docs directory is never modified. Requires Python 3.9+."""
import argparse
from collections import defaultdict
from datetime import datetime, timezone
from getpass import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import quote, urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
MIME = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif'}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

OPENER = build_opener(NoRedirect())

def identifier(prefix, value):
    return prefix + '-' + hashlib.sha256(str(value).encode()).hexdigest()[:24]

def records(cfg, table, fields, token):
    offset = None
    seen = set()
    path = 'https://api.airtable.com/v0/' + quote(cfg['base_id'], safe='') + '/' + quote(table, safe='')
    for _ in range(100):
        query = [('pageSize', '100')] + [('fields[]', f) for f in dict.fromkeys(fields)]
        if cfg.get('use_field_ids'): query.append(('returnFieldsByFieldId','true'))
        if offset: query.append(('offset', offset))
        req = Request(path + '?' + urlencode(query), headers={'Authorization':'Bearer '+token,'Accept':'application/json'})
        with OPENER.open(req, timeout=15) as response:
            payload=response.read(8_000_001)
            if len(payload)>8_000_000: raise ValueError('API response too large')
            page=json.loads(payload)
        yield from page['records']
        offset=page.get('offset')
        if not offset:return
        if offset in seen:raise ValueError('Repeated pagination cursor')
        seen.add(offset)
    raise ValueError('Pagination limit reached')

def snapshot(cfg, recipe_rows, step_rows):
    recipe_fields, step_fields = cfg['recipe_fields'], cfg['step_fields']
    photos, linked = {}, defaultdict(list)
    def photo_names(items):
        result=[]
        for item in items or []:
            ext=MIME.get(item.get('type'))
            if not ext:continue
            name=identifier('photo',item['id'])+ext
            photos[name]=item;result.append(name)
        return result
    def val(fields,mapping,key,default=''):
        return fields.get(mapping.get(key,''),default)
    for row in step_rows:
        f=row['fields']
        n=val(f,step_fields,'n',99999)
        if not isinstance(n,int):n=99999
        step={'n':n,'text':str(val(f,step_fields,'text')),'photos':photo_names(val(f,step_fields,'photos',[]))}
        for link in val(f,step_fields,'recipe',[]):linked[link].append(step)
    recipes=[]
    for row in recipe_rows:
        f=row['fields']; rid=row['id']; title=str(val(f,recipe_fields,'title')).strip()
        if not title:continue
        date=str(val(f,recipe_fields,'date') or row.get('createdTime',''))[:10]
        recipes.append({'id':identifier('recipe',rid),'title':title,'date':date,
            'materials':str(val(f,recipe_fields,'materials')),'method':str(val(f,recipe_fields,'method')),
            'note':str(val(f,recipe_fields,'note')),'photos':photo_names(val(f,recipe_fields,'photos',[])),
            'steps':sorted(linked[rid],key=lambda s:s['n'])})
    if not recipes:raise ValueError('No named recipes; existing local data kept')
    recipes.sort(key=lambda r:(r['date'],r['id']),reverse=True)
    used={p for r in recipes for row in [r,*r['steps']] for p in row['photos']}
    return {'synced':datetime.now(timezone.utc).isoformat(),'recipes':recipes},{p:photos[p] for p in used}

def trusted_attachment(url):
    try:addr=urlsplit(url)
    except ValueError:return False
    host=addr.hostname or ''
    try:return addr.scheme=='https' and not addr.username and not addr.password and addr.port in (None,443) and (host=='airtableusercontent.com' or host.endswith('.airtableusercontent.com') or host=='dl.airtable.com')
    except ValueError:return False

def fetch_photo(item, dest):
    url=item['url'];expected=item.get('type')
    for _ in range(3):
        if not trusted_attachment(url):raise ValueError('Unexpected attachment host')
        try:
            with OPENER.open(Request(url),timeout=15) as res:
                if res.headers.get_content_type() not in (expected,'application/octet-stream'):raise ValueError('Unexpected attachment type')
                total=0
                with dest.open('wb') as out:
                    while True:
                        chunk=res.read(65536)
                        if not chunk:break
                        total+=len(chunk)
                        if total>35*1024*1024:raise ValueError('Attachment too large')
                        out.write(chunk)
                if not total or (item.get('size') and item['size']!=total):raise ValueError('Incomplete attachment')
                return
        except HTTPError as error:
            try:
                if error.code not in (301,302,303,307,308) or not error.headers.get('Location'):raise
                url=urljoin(url,error.headers['Location'])
            finally:error.close()
    raise ValueError('Attachment redirect limit reached')

def private_site(cfg,token):
    result,attachments=snapshot(cfg,records(cfg,cfg['recipe_table'],cfg['recipe_fields'].values(),token),records(cfg,cfg['step_table'],cfg['step_fields'].values(),token))
    local=ROOT/'.local'
    if local.is_symlink():raise ValueError('Refusing symlinked local directory')
    local.mkdir(mode=0o700,exist_ok=True)
    target=local/'site'
    if target.is_symlink():raise ValueError('Refusing symlinked local site')
    with TemporaryDirectory(prefix='.import-',dir=local) as td:
        stage=Path(td)/'site';shutil.copytree(ROOT/'docs',stage)
        shutil.rmtree(stage/'photos');(stage/'photos').mkdir()
        for name,item in attachments.items():fetch_photo(item,stage/'photos'/name)
        (stage/'recipes.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        index=stage/'index.html';index.write_text(index.read_text(encoding='utf-8').replace('サンプルレシピ・デモ版','ローカルレシピ').replace('公開レシピ・デモ版','ローカルレシピ'),encoding='utf-8')
        backup=Path(td)/'previous'
        if target.exists():os.replace(target,backup)
        try:os.replace(stage,target)
        except BaseException:
            if backup.exists():os.replace(backup,target)
            raise
    print(f"Imported {len(result['recipes'])} recipes and {len(attachments)} images into ignored .local/site only.")

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--config',required=True,type=Path);args=parser.parse_args()
    cfg=json.loads(args.config.read_text(encoding='utf-8'))
    token=os.environ.get('AIRTABLE_TOKEN') or getpass('Airtable read-only personal access token: ')
    if not re.fullmatch(r'pat[A-Za-z0-9]+\.[A-Za-z0-9]+',token):parser.error('Invalid personal access token format')
    try:private_site(cfg,token)
    except (ValueError,KeyError,OSError,HTTPError) as error:
        # Never log the token, signed attachment URLs, data or arbitrary API bodies.
        print('Import failed; the prior private site is unchanged. Check base/table/field mapping and permissions. Error:',type(error).__name__)
        raise SystemExit(1)

if __name__=='__main__':main()
