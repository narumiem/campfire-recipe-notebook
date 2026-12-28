#!/usr/bin/env python3
"""Local-only SQLite recipe manager. GitHub Pages continues serving the static demo."""
import argparse
import base64
import hashlib
import json
import re
import secrets
from functools import partial
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote
from uuid import uuid4

ROOT = Path(__file__).resolve().parent
DOCS = ROOT / "docs"
LOCAL = ROOT / ".local"
ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}")
PHOTO = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}\.(jpg|jpeg|png|webp|gif|avif)", re.I)
MIMES = {"jpg":"image/jpeg","jpeg":"image/jpeg","png":"image/png","webp":"image/webp","gif":"image/gif","avif":"image/avif"}
MAX_PHOTO = 16 * 1024 * 1024
MAX_BODY = 64 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS recipes (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, date TEXT NOT NULL,
 materials TEXT NOT NULL, method TEXT NOT NULL, note TEXT NOT NULL,
 photos TEXT NOT NULL, position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS steps (
 recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
 n INTEGER NOT NULL, text TEXT NOT NULL, photos TEXT NOT NULL,
 PRIMARY KEY (recipe_id,n)
);
CREATE TABLE IF NOT EXISTS photos (
 name TEXT PRIMARY KEY, mime TEXT NOT NULL, content BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

def now():
    return datetime.now(timezone.utc).isoformat()

@contextmanager
def connect(path):
    db = sqlite3.connect(path, timeout=15)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        with db:
            yield db
    finally:
        db.close()

def initialize(path):
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    if path.is_symlink() or path.parent.is_symlink():
        raise ValueError("Refusing symlinked database")
    with connect(path) as db:
        db.executescript(SCHEMA)

def text_field(val, limit=100000):
    if not isinstance(val,str) or len(val)>limit:
        raise ValueError("文字数または入力形式を確認してください")
    return val.strip()

def image_type(content):
    if content.startswith(b"\xff\xd8\xff"): return "jpg"
    if content.startswith(b"\x89PNG\r\n\x1a\n"): return "png"
    if content.startswith((b"GIF87a",b"GIF89a")): return "gif"
    if content.startswith(b"RIFF") and content[8:12]==b"WEBP": return "webp"
    if content[4:8]==b"ftyp" and content[8:12] in (b"avif",b"avis"): return "avif"
    raise ValueError("JPEG・PNG・WebP・GIF・AVIFの写真を選んでください")

def store_photo(db, content):
    if not content or len(content)>MAX_PHOTO: raise ValueError("写真は1枚16MB以内にしてください")
    ext=image_type(content)
    name=hashlib.sha256(content).hexdigest()+"."+ext
    db.execute("INSERT OR IGNORE INTO photos VALUES(?,?,?)",(name,MIMES[ext],content))
    return name

def photo_list(db, names):
    if not isinstance(names,list) or len(names)>24: raise ValueError("写真は1項目24枚以内です")
    for name in names:
        if not isinstance(name,str) or not PHOTO.fullmatch(name) or not db.execute("SELECT 1 FROM photos WHERE name=?",(name,)).fetchone():
            raise ValueError("写真が見つかりません")
    return json.dumps(list(dict.fromkeys(names)),ensure_ascii=False)

def save_recipe(db, r):
    rid=text_field(r.get("id") or uuid4().hex,100)
    if not ID.fullmatch(rid) or rid=="recent": raise ValueError("無効なレシピID")
    title=text_field(r["title"],200)
    if not title: raise ValueError("料理名を入力してください")
    date=text_field(r.get("date",""),40)
    materials=text_field(r.get("materials",""))
    method=text_field(r.get("method",""))
    note=text_field(r.get("note",""))
    steps=r.get("steps",[])
    if not isinstance(steps,list) or len(steps)>100: raise ValueError("手順は100件までです")
    old=db.execute("SELECT position FROM recipes WHERE id=?",(rid,)).fetchone()
    pos=old[0] if old else db.execute("SELECT COALESCE(MAX(position),0)+1 FROM recipes").fetchone()[0]
    db.execute("""INSERT INTO recipes VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,date=excluded.date,materials=excluded.materials,
      method=excluded.method,note=excluded.note,photos=excluded.photos""",
      (rid,title,date,materials,method,note,photo_list(db,r.get("photos",[])),pos))
    db.execute("DELETE FROM steps WHERE recipe_id=?",(rid,))
    for i,s in enumerate(steps,1):
        db.execute("INSERT INTO steps VALUES(?,?,?,?)",(rid,i,text_field(s.get("text","")),photo_list(db,s.get("photos",[]))))
    db.execute("INSERT OR REPLACE INTO meta VALUES('synced',?)",(now(),))
    return rid

def snapshot(db):
    recipes=[]
    for row in db.execute("SELECT * FROM recipes ORDER BY CASE WHEN date='' THEN 1 ELSE 0 END,date DESC,position DESC,id"):
        r={k:row[k] for k in ("id","title","date","materials","method","note")}
        r["photos"]=json.loads(row["photos"])
        r["steps"]=[{"n":s["n"],"text":s["text"],"photos":json.loads(s["photos"])} for s in db.execute("SELECT * FROM steps WHERE recipe_id=? ORDER BY n",(row["id"],))]
        recipes.append(r)
    stamp=db.execute("SELECT value FROM meta WHERE key='synced'").fetchone()
    return {"synced":stamp[0] if stamp else "", "recipes":recipes}

def import_site(db_path, site, only_if_empty=False):
    source=json.loads((site/"recipes.json").read_text(encoding="utf-8"))
    with connect(db_path) as db:
        if only_if_empty and db.execute("SELECT 1 FROM recipes LIMIT 1").fetchone():
            raise ValueError("既存レシピがあるためデモは追加しません")
        for r in source["recipes"]:
            for row in [r,*r.get("steps",[])]:
                names=[]
                for name in row.get("photos",[]):
                    if not PHOTO.fullmatch(name): raise ValueError("Unexpected photo filename")
                    image_path=site/"photos"/name
                    if image_path.stat().st_size>MAX_PHOTO: raise ValueError("Photo too large")
                    names.append(store_photo(db,image_path.read_bytes()))
                row["photos"]=names
            # Refuse to overwrite any existing recipe unless it is a fresh import.
            if db.execute("SELECT 1 FROM recipes WHERE id=?",(r["id"],)).fetchone(): r["id"]=uuid4().hex
            save_recipe(db,r)
    return len(source["recipes"])

def local_index(show_management=True):
    html=(DOCS/"index.html").read_text(encoding="utf-8")
    html=html.replace("公開レシピ・デモ版","ローカルSQLite").replace("サンプルレシピ・デモ版","ローカルSQLite")
    if not show_management: return html
    html=html.replace('class="wrap bottom-nav-items"','class="wrap bottom-nav-items local-nav"')
    icon='<a class="nav-action" id="nav-manage" href="/manage" aria-label="レシピ管理" title="レシピ管理"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l4.7-1.1L20 7.6l-3.6-3.6L5.1 15.3 4 20Zm9.9-13.5 3.6 3.6"/></svg></a>\n'
    return html.replace('<button class="nav-action" id="nav-top"',icon+'<button class="nav-action" id="nav-top"',1)

class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kw):
        super().__init__(*args,directory=str(DOCS),**kw)
    def log_message(self,*args):
        pass  # Local recipe URLs and data are not logged.
    def allowed_host(self):
        return self.headers.get("Host","") in {f"127.0.0.1:{self.server.server_port}",f"localhost:{self.server.server_port}"}
    def output(self,body,mime="application/json; charset=utf-8",status=200):
        if mime.startswith("application/json") and not isinstance(body,bytes):
            body=json.dumps(body,ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","no-referrer")
        self.end_headers()
        if self.command!="HEAD": self.wfile.write(body)
    def do_HEAD(self):
        self.do_GET()
    def do_GET(self):
        if not self.allowed_host(): self.send_error(403);return
        path=urlsplit(self.path).path
        if path=="/recipes.json":
            with connect(self.server.db_path) as db: payload=snapshot(db)
            self.output(payload);return
        if path.startswith("/photos/"):
            name=path.removeprefix("/photos/")
            if not PHOTO.fullmatch(name): self.send_error(404);return
            with connect(self.server.db_path) as db: photo=db.execute("SELECT mime,content FROM photos WHERE name=?",(name,)).fetchone()
            if photo: self.output(photo["content"],photo["mime"])
            else: self.send_error(404)
            return
        if path in ("/","/index.html"):
            html=local_index(self.server.show_management)
            self.output(html.encode(),"text/html; charset=utf-8");return
        if path=="/manage":
            html=(ROOT/"tools"/"editor.html").read_text(encoding="utf-8").replace("__LOCAL_CSRF__",self.server.csrf)
            self.output(html.encode(),"text/html; charset=utf-8");return
        if path=="/editor.js":
            self.output((ROOT/"tools"/"editor.js").read_bytes(),"application/javascript; charset=utf-8");return
        # Serve only known static files at the site root, never directories or local databases.
        if path.count("/")!=1 or not (DOCS/path[1:]).is_file() or path.startswith("/."):
            self.send_error(404);return
        return super().do_GET()
    def do_POST(self):
        if (not self.allowed_host() or self.headers.get("Origin") not in {f"http://127.0.0.1:{self.server.server_port}",f"http://localhost:{self.server.server_port}"}
            or not secrets.compare_digest(self.headers.get("X-Recipe-CSRF",""),self.server.csrf)):
            self.send_error(403);return
        try:
            length=int(self.headers.get("Content-Length","0"))
            if length<=0 or length>MAX_BODY: raise ValueError("データが大きすぎます")
            if self.headers.get_content_type()!="application/json": raise ValueError("Invalid request content")
            r=json.loads(self.rfile.read(length))
            with connect(self.server.db_path) as db:
                if self.path=="/api/save":
                    def unpack(items):
                        if not isinstance(items,list) or len(items)>24: raise ValueError("写真は1項目24枚以内です")
                        names=[]
                        for item in items:
                            if isinstance(item,str): names.append(item)
                            else: names.append(store_photo(db,base64.b64decode(item["data"],validate=True)))
                        return names
                    for row in [r,*r.get("steps",[])]: row["photos"]=unpack(row.get("photos",[]))
                    rid=save_recipe(db,r)
                elif self.path=="/api/delete":
                    rid=text_field(r.get("id",""),100)
                    db.execute("DELETE FROM recipes WHERE id=?",(rid,))
                    db.execute("INSERT OR REPLACE INTO meta VALUES('synced',?)",(now(),))
                else: self.send_error(404);return
            self.output({"ok":True,"id":rid})
        except (ValueError,KeyError,TypeError,sqlite3.Error) as e:
            self.output({"ok":False,"error":str(e) if isinstance(e,ValueError) else "保存できませんでした"},status=400)
    def list_directory(self,*args,**kwargs):
        self.send_error(404)

class ReadOnlyHandler(SimpleHTTPRequestHandler):
    """Serve a static demo or private Airtable snapshot; never expose SQLite/editor paths."""
    def __init__(self,*args,site,**kw):
        self.site=site
        super().__init__(*args,directory=str(site),**kw)
    def log_message(self,*args):
        pass
    def permitted(self):
        if self.headers.get("Host","") not in {f"127.0.0.1:{self.server.server_port}",f"localhost:{self.server.server_port}"}:
            self.send_error(403);return False
        path=unquote(urlsplit(self.path).path)
        if path=="/": return True
        if path.startswith("/photos/"):
            name=path[8:]
            if re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}\.(?:png|jpe?g|webp|gif|avif|svg)",name,re.I):
                return (self.site/"photos"/name).is_file() or self.deny_missing()
        elif path.count("/")==1 and not path.startswith("/.") and (self.site/path[1:]).is_file():
            return True
        return self.deny_missing()
    def deny_missing(self):
        self.send_error(404);return False
    def do_GET(self):
        if self.permitted(): super().do_GET()
    def do_HEAD(self):
        if self.permitted(): super().do_HEAD()
    def list_directory(self,*args,**kwargs):
        self.send_error(404)

def settings(config_path, mode=None, show_management=None, port=None):
    conf=json.loads(config_path.read_text(encoding="utf-8")) if config_path.is_file() else {}
    if not isinstance(conf,dict): raise ValueError("設定ファイルはJSONオブジェクトにしてください")
    selected=mode if mode is not None else conf.get("mode","sqlite")
    if selected not in ("sqlite","airtable","pages"): raise ValueError("mode は sqlite / airtable / pages です")
    manage=show_management if show_management is not None else conf.get("show_management",True)
    if type(manage) is not bool: raise ValueError("show_management は true / false です")
    default_port={"sqlite":8000,"airtable":8001,"pages":8002}[selected]
    chosen_port=default_port if port is None else port
    if type(chosen_port) is not int or not 0<=chosen_port<=65535: raise ValueError("port が無効です")
    return selected,manage and selected=="sqlite",chosen_port

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config",type=Path,default=ROOT/"config.json",help="Local JSON settings (ignored by Git)")
    parser.add_argument("--mode",choices=("sqlite","airtable","pages"),help="Override config mode")
    parser.add_argument("--show-management",action=argparse.BooleanOptionalAction,default=None,help="Show/hide SQLite management navigation")
    parser.add_argument("--port",type=int,help="Override the mode's default port")
    parser.add_argument("--db",type=Path,default=LOCAL/"recipes.sqlite3")
    parser.add_argument("--demo",action="store_true",help="Add the public demo recipes to an empty SQLite database")
    parser.add_argument("--import-site",type=Path,help="Import an independently prepared private JSON site into SQLite")
    args=parser.parse_args()
    try: mode,show_management,port=settings(args.config,args.mode,args.show_management,args.port)
    except (ValueError,OSError) as e: parser.error(str(e))
    if mode=="sqlite":
        initialize(args.db)
        if args.demo: print("Imported",import_site(args.db,DOCS,only_if_empty=True),"demo recipes")
        if args.import_site: print("Imported",import_site(args.db,args.import_site),"recipes")
        server=ThreadingHTTPServer(("127.0.0.1",port),Handler)
        server.db_path=args.db;server.csrf=secrets.token_urlsafe(32);server.show_management=show_management
    else:
        if args.demo or args.import_site: parser.error("--demo / --import-site はSQLiteモード専用です")
        site=DOCS if mode=="pages" else LOCAL/"site"
        if not (site/"recipes.json").is_file():
            parser.error("Airtableのデータが未取得です。先に tools/import_airtable.py で取り込んでください。")
        server=ThreadingHTTPServer(("127.0.0.1",port),partial(ReadOnlyHandler,site=site))
    print(f"レシピ帖 ({mode}): http://127.0.0.1:{server.server_port}/",flush=True)
    if mode=="sqlite": print(f"管理画面: http://127.0.0.1:{server.server_port}/manage",flush=True)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally: server.server_close()

if __name__=="__main__": main()
