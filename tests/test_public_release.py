import importlib.util
import json
from pathlib import Path
import re
import struct
import unittest

ROOT=Path(__file__).resolve().parents[1]; DOCS=ROOT/'docs'
spec=importlib.util.spec_from_file_location('import_airtable',ROOT/'tools/import_airtable.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class PublicRelease(unittest.TestCase):
    def test_demo_schema_and_assets(self):
        data=json.loads((DOCS/'recipes.json').read_text());self.assertTrue(data['recipes'])
        ids=set()
        for r in data['recipes']:
            self.assertNotIn(r['id'],ids);ids.add(r['id']);self.assertRegex(r['id'],r'^[a-z0-9-]+$')
            for item in [r,*r['steps']]:
                for p in item['photos']:self.assertTrue((DOCS/'photos'/p).is_file())
        for p in re.findall(r'(?:src|href)="(\./[^"#?]+)',(DOCS/'index.html').read_text()):self.assertTrue((DOCS/p).is_file(),p)
        for icon in json.loads((DOCS/'manifest.webmanifest').read_text())['icons']:self.assertTrue((DOCS/icon['src'].split('?')[0]).is_file())
    def test_map_private_rows(self):
        cfg=json.loads((ROOT/'tools/airtable-config.example.json').read_text())
        rows=[{'id':'private-recipe-id','createdTime':'2026-01-01T00:00:00Z','fields':{'Title':'Example','Ingredients':'Rice 100g','Photos':[{'id':'private-photo-id','type':'image/png','url':'https://airtableusercontent.com/example-token'}]}}]
        steps=[{'id':'private-step-id','fields':{'Recipe':['private-recipe-id'],'Number':2,'Instruction':'Cook'}},{'id':'another-step','fields':{'Recipe':['private-recipe-id'],'Number':1,'Instruction':'Prepare'}}]
        data,photos=mod.snapshot(cfg,rows,steps);serialized=json.dumps(data)
        self.assertNotIn('private-recipe-id',serialized);self.assertNotIn('private-photo-id',serialized);self.assertNotIn('example-token',serialized)
        self.assertEqual([s['n'] for s in data['recipes'][0]['steps']],[1,2]);self.assertEqual(len(photos),1)
    def test_reject_untrusted_photo_origins(self):
        for url in ['http://airtableusercontent.com/a','https://evil.example/a','https://airtableusercontent.com.evil.example/a','https://name:password@airtableusercontent.com/a','https://airtableusercontent.com:8080/a']:
            self.assertFalse(mod.trusted_attachment(url))
        self.assertTrue(mod.trusted_attachment('https://images.airtableusercontent.com/a'))
    def test_real_public_selection_and_photo_metadata(self):
        recipes=json.loads((DOCS/'recipes.json').read_text())['recipes']
        self.assertEqual(len(recipes),6)
        names={name for recipe in recipes for row in [recipe,*recipe['steps']] for name in row['photos']}
        self.assertEqual(len(names),7); self.assertEqual(names,{p.name for p in (DOCS/'photos').iterdir() if p.is_file()})
        for name in names:
            b=(DOCS/'photos'/name).read_bytes()
            self.assertNotIn(b'http://ns.adobe.com/xap',b)
            if b'Exif\x00\x00' in b:
                t=b[b.index(b'Exif\x00\x00')+6:]; order='<' if t[:2]==b'II' else '>'
                offset=struct.unpack_from(order+'I',t,4)[0]; count=struct.unpack_from(order+'H',t,offset)[0]
                tags={struct.unpack_from(order+'H',t,offset+2+12*i)[0] for i in range(count)}
                self.assertNotIn(0x8825,tags) # GPS directory
                self.assertLessEqual(tags,{0x8769,0x112,0x11a,0x11b,0x128})
    def test_no_personal_records_in_public_data(self):
        for p in [*DOCS.glob('*.json'),*DOCS.glob('*.js'),*DOCS.glob('*.html')]:
            self.assertNotRegex(p.read_text(),r"[\"'](?:app|tbl|rec|att|fld)[A-Za-z0-9]{14}[\"']")

if __name__=='__main__':unittest.main()
