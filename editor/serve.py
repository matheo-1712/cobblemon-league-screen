"""Sert l'éditeur en local, comme GitHub Pages le fera : python editor/serve.py, puis http://localhost:8765

Le site publié contient un dossier res/ copié depuis les ressources du mod (voir
.github/workflows/pages.yml). Ici, res/ est lu directement dans src/main/resources.
"""

import http.server
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
RESOURCES = os.path.join(ROOT, "..", "src", "main", "resources")
RES = {
    "/res/textures/": os.path.join(RESOURCES, "assets", "cobblemon-league-screen", "textures"),
    "/res/lang/": os.path.join(RESOURCES, "assets", "cobblemon-league-screen", "lang"),
    "/res/themes/": os.path.join(RESOURCES, "data", "cobblemon-league-screen", "leaguescreen", "themes"),
}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def translate_path(self, path):
        clean = path.split("?", 1)[0].split("#", 1)[0]
        for prefix, folder in RES.items():
            if clean.startswith(prefix):
                rest = clean[len(prefix):]
                target = os.path.normpath(os.path.join(folder, *rest.split("/")))
                if os.path.commonpath([target, os.path.normpath(folder)]) == os.path.normpath(folder):
                    return target
        return super().translate_path(path)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f"Éditeur : http://localhost:{port}")
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
