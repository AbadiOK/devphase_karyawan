"""Server sederhana: menyajikan aplikasi + menyimpan perubahan ke file data/*.json (AJAX POST).
Jalankan:  python server.py   lalu buka http://localhost:8000"""
import base64, json, os, shutil, http.server, socketserver

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
SEED = os.path.join(DATA, "seed")
NAMES = ("karyawan", "absensi", "pengajuan")
if not os.path.isdir(SEED):  # cadangan data awal untuk tombol reset
    os.makedirs(SEED)
    for n in NAMES:
        shutil.copy(f"{DATA}/{n}.json", f"{SEED}/{n}.json")

class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def kirim(self, obj, kode=200):
        b = json.dumps(obj).encode()
        self.send_response(kode)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path.split("?")[0] == "/api/ping":
            return self.kirim({"ok": True})
        super().do_GET()

    def do_POST(self):
        p = self.path.split("?")[0]
        if p == "/api/upload-foto":
            try:
              d = json.loads(
              self.rfile.read(int(self.headers.get("Content-Length", 0)))
              )
              os.makedirs(os.path.join(ROOT, "uploads"), exist_ok=True)
              nama_file = f"{d['kid']}_{d['tanggal']}_{d['jenis']}.jpg"
              rel_path = f"uploads/{nama_file}"
              raw_b64 = d["foto"].split(",", 1)[-1]
              with open(os.path.join(ROOT, rel_path), "wb") as f:
                f.write(base64.b64decode(raw_b64))
              return self.kirim({"ok": True, "path": rel_path})
            except Exception as e:
              return self.kirim({"ok": False, "error": str(e)}, 400)
        if p == "/api/simpan":
            try:
                d = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                assert all(isinstance(d.get(n), list) for n in NAMES), "format data tidak valid"
                for n in NAMES:
                    with open(f"{DATA}/{n}.json", "w", encoding="utf-8") as f:
                        json.dump(d[n], f, indent=2, ensure_ascii=False)
                return self.kirim({"ok": True})
            except Exception as e:
                return self.kirim({"ok": False, "error": str(e)}, 400)
        if p == "/api/reset":
            for n in NAMES:
                shutil.copy(f"{SEED}/{n}.json", f"{DATA}/{n}.json")
            return self.kirim({"ok": True})
        self.send_error(404)

if __name__ == "__main__":
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("", 8000), Handler) as srv:
        print("Buka http://localhost:8000  (Ctrl+C untuk berhenti)")
        srv.serve_forever()
