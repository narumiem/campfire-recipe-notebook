import importlib.util
import json
from pathlib import Path
import tempfile
from functools import partial
from threading import Thread
from urllib.request import urlopen
from urllib.error import HTTPError
import unittest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location("recipe_server", ROOT/"server.py")
server=importlib.util.module_from_spec(spec); spec.loader.exec_module(server)

class SQLiteRecipeTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.db=Path(self.tmp.name)/"test.sqlite3"
        server.initialize(self.db)
    def tearDown(self):
        self.tmp.cleanup()
    def test_manage_navigation_local_only(self):
        self.assertIn('id="nav-manage"',server.local_index())
        self.assertIn('local-nav',server.local_index())
        self.assertNotIn('id="nav-manage"',(ROOT/'docs/index.html').read_text())
        self.assertNotIn('id="nav-manage"',server.local_index(False))
    def test_mode_settings_and_cli_overrides(self):
        config=Path(self.tmp.name)/"config.json"
        self.assertEqual(server.settings(config),("sqlite",True,8000))
        config.write_text('{"mode":"sqlite","show_management":false}')
        self.assertEqual(server.settings(config),("sqlite",False,8000))
        self.assertEqual(server.settings(config,show_management=True),("sqlite",True,8000))
        self.assertEqual(server.settings(config,mode="pages",show_management=True),("pages",False,8002))
        self.assertEqual(server.settings(config,mode="airtable"),("airtable",False,8001))
        self.assertEqual(server.settings(config,port=9000),("sqlite",False,9000))
        config.write_text('{"mode":"invalid"}')
        with self.assertRaises(ValueError): server.settings(config)
    def test_http_modes_and_hidden_management(self):
        def check(handler, setup, assertions):
            http=server.ThreadingHTTPServer(("127.0.0.1",0),handler)
            setup(http)
            thread=Thread(target=http.serve_forever,daemon=True);thread.start()
            base=f"http://127.0.0.1:{http.server_port}"
            def get(path):
                with urlopen(base+path,timeout=3) as response: return response.read()
            try: assertions(get)
            finally: http.shutdown();http.server_close();thread.join()
        def no_manage(get, expected_title):
            self.assertNotIn(b'id="nav-manage"',get("/"))
            self.assertEqual(json.loads(get("/recipes.json"))["recipes"][0]["title"],expected_title)
            with self.assertRaises(HTTPError) as e: get("/manage")
            self.assertEqual(e.exception.code,404)
        original=json.loads((ROOT/"docs/recipes.json").read_text())
        check(partial(server.ReadOnlyHandler,site=ROOT/"docs"),lambda h:None,
              lambda get:no_manage(get,original["recipes"][0]["title"]))
        # Isolated synthetic Airtable snapshot, no API calls or user's data.
        site=Path(self.tmp.name)/"airtable-test";site.mkdir()
        (site/"index.html").write_text((ROOT/"docs/index.html").read_text())
        (site/"recipes.json").write_text(json.dumps({"recipes":[{"title":"Synthetic Airtable"}]}))
        check(partial(server.ReadOnlyHandler,site=site),lambda h:None,
              lambda get:no_manage(get,"Synthetic Airtable"))
        def setup(h):
            h.db_path=self.db;h.csrf="test";h.show_management=False
        def sqlite_hidden(get):
            self.assertNotIn(b'id="nav-manage"',get("/"))
            self.assertIn(b'id="form"',get("/manage"))
            self.assertEqual(json.loads(get("/recipes.json"))["recipes"],[])
        check(server.Handler,setup,sqlite_hidden)
    def test_empty_then_import_demo_and_persist(self):
        with server.connect(self.db) as db: self.assertEqual(server.snapshot(db)["recipes"],[])
        self.assertEqual(server.import_site(self.db,ROOT/"docs",only_if_empty=True),6)
        with server.connect(self.db) as db:
            recipes=server.snapshot(db)["recipes"]
            self.assertEqual(len(recipes),6)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM photos").fetchone()[0],7)
            for r in recipes:
                self.assertTrue(r["steps"]); self.assertTrue(r["photos"])
        with self.assertRaises(ValueError): server.import_site(self.db,ROOT/"docs",only_if_empty=True)
    def test_edit_and_delete_no_public_change(self):
        public=(ROOT/"docs/recipes.json").read_bytes()
        img=next((ROOT/"docs/photos").glob("*.jpg")).read_bytes()
        with server.connect(self.db) as db:
            name=server.store_photo(db,img)
            rid=server.save_recipe(db,{"title":"Test","materials":"米","photos":[name],"steps":[{"text":"炊く。","photos":[name]}]})
        with server.connect(self.db) as db:
            r=server.snapshot(db)["recipes"][0]
            self.assertEqual(r["steps"][0]["photos"],[name]);self.assertEqual(r["materials"],"米")
            r["title"]="Edited";server.save_recipe(db,r)
        with server.connect(self.db) as db:
            self.assertEqual(server.snapshot(db)["recipes"][0]["title"],"Edited")
            db.execute("DELETE FROM recipes WHERE id=?",(rid,))
            self.assertEqual(db.execute("SELECT COUNT(*) FROM steps").fetchone()[0],0)
        self.assertEqual((ROOT/"docs/recipes.json").read_bytes(),public)
    def test_invalid_photo_transaction(self):
        with self.assertRaises(ValueError):
            with server.connect(self.db) as db:
                server.save_recipe(db,{"title":"Invalid","steps":[{"text":"x","photos":["missing.jpg"]}]})
        with server.connect(self.db) as db:
            self.assertFalse(server.snapshot(db)["recipes"])
            with self.assertRaises(ValueError): server.store_photo(db,b"<svg onload='x'>")
if __name__=="__main__": unittest.main()
