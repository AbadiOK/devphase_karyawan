/* ===== Konfigurasi & state ===== */
let JAM_MASUK = "08:00", JAM_PULANG = "17:00";
const KEY = "absensi_db_v4", JAM_KEY = "hadirin_jam_v1";
let karyawan = [], absensi = [], pengajuan = [], me = null, aktif = "dashboard";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const toMin = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const durasi = m => m <= 0 ? "-" : (m >= 60 ? Math.floor(m / 60) + " jam " : "") + (m % 60 ? (m % 60) + " menit" : "");
const nextId = arr => arr.reduce((m, x) => Math.max(m, x.id), 0) + 1;
const namaK = id => (karyawan.find(k => k.id === id) || { nama: "(dihapus)" }).nama;
const divisiK = id => (karyawan.find(k => k.id === id) || {}).divisi || "-";
let modeServer = false, infoMuat = "";
const store = {
  get() { try { return localStorage.getItem(KEY); } catch (e) { return null; } },
  del() { try { localStorage.removeItem(KEY); } catch (e) {} },
  ok() { try { localStorage.setItem("__t", "1"); localStorage.removeItem("__t"); return true; } catch (e) { return false; } }
};
function notif(t, bahaya) {
  const el = document.createElement("div"); el.className = "notif" + (bahaya ? " bahaya" : ""); el.textContent = t;
  $("#toast").appendChild(el); setTimeout(() => el.remove(), bahaya ? 9000 : 2500);
}
function labelSimpan() {
  const aman = modeServer || store.ok(), el = $("#sumber");
  if (!el) return;
  el.textContent = aman ? "Status Sistem: Tersinkronisasi" : "Peringatan: Penyimpanan sesi diblokir browser";
  el.className = "badge border " + (aman ? "text-bg-light" : "text-bg-danger");
}

async function simpan() {
  const data = { karyawan, absensi, pengajuan };
  if (modeServer) {
    try {
      const r = await fetch("api/simpan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data)
      });
      if (!r.ok) throw new Error(r.status);
      return notif("Data berhasil disimpan.");
    } catch (e) {
      modeServer = false;
    }
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    notif("Data berhasil disimpan.");
  } catch (e) {
    notif("Gagal menyimpan perubahan: akses penyimpanan browser diblokir.", true);
  }
  labelSimpan();
}
const fmtD = d => d.toLocaleDateString("sv-SE");
const hariIni = () => fmtD(new Date());
const jamKini = () => new Date().toTimeString().slice(0, 5);
const BADGE = { "Tepat Waktu": "success", Terlambat: "warning", Izin: "info", Sakit: "secondary", Cuti: "primary", Alpa: "danger",
                Pending: "warning", Approved: "success", Rejected: "danger", User: "secondary", Manager: "info", Admin: "dark", Administrator: "primary" };

/* ===== Matriks menu & hak akses (RBAC) ===== */
const MENU = {
  dashboard: { j: "Dashboard", r: "User Manager Admin" },
  checkin:   { j: "Absensi Karyawan", r: "User Manager Admin" },
  absensi:   { j: "History / Data Absensi", r: "User Manager Admin" },
  pengajuan: { j: "Pengajuan Ketidakhadiran", r: "User Manager Admin" },
  approval:  { j: "Approval Ketidakhadiran", r: "Manager Admin" },
  report:    { j: "Report / Rekapitulasi", r: "Manager Admin" },
  master:    { j: "User Management", r: "Admin Administrator" },
  jamkerja:  { j: "Pengaturan Jam Kerja", r: "Admin" },
  branding:  { j: "Pengaturan Branding", r: "Administrator" }
};
const isAdmin = () => me && (me.role === "Admin" || me.role === "Administrator");
const boleh = v => MENU[v].r.split(" ").includes(me.role);
const timScope = () => isAdmin() ? karyawan.filter(k => k.role !== "Administrator") : me.role === "Manager" ? karyawan.filter(k => k.divisi === me.divisi && k.role !== "Administrator") : [me];
const idScope = () => timScope().map(k => k.id);
const bolehApprove = p => p.kid !== me.id && (isAdmin() || (me.role === "Manager" && divisiK(p.kid) === me.divisi));
let streamKamera = null;
async function aturKamera(nyala) {
  if (!nyala) {
    if (streamKamera) { streamKamera.getTracks().forEach(t => t.stop()); streamKamera = null; }
    if ($("#vidKamera")) $("#vidKamera").srcObject = null;
    return;
  }
  if (streamKamera) return;
  $("#kamStatus").classList.remove("d-none");
  $("#kamStatus").textContent = "Mengaktifkan kamera...";
  $("#kamErr").textContent = "";
  try {
    streamKamera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
    $("#vidKamera").srcObject = streamKamera;
    $("#kamStatus").classList.add("d-none");
  } catch (e) {
    $("#kamStatus").textContent = "Kamera tidak tersedia";
    $("#kamErr").textContent = "Izin kamera ditolak atau perangkat tidak mendukung kamera.";
  }
}

/* ===== Logika algoritma: keterlambatan & status kehadiran ===== */
function hitung(a) {
  if (a.ket !== "Hadir") return { status: a.ket, telat: 0, cepat: 0 };
  const telat = a.masuk ? Math.max(0, toMin(a.masuk) - toMin(JAM_MASUK)) : 0;
  const cepat = a.pulang ? Math.max(0, toMin(JAM_PULANG) - toMin(a.pulang)) : 0;
  return { status: telat > 0 ? "Terlambat" : "Tepat Waktu", telat, cepat };
}
function daftarHari(m, s) { // hari kerja (Senin-Jumat) dalam rentang tanggal
  const r = [];
  for (let d = new Date(m + "T00:00:00"); d <= new Date(s + "T00:00:00"); d.setDate(d.getDate() + 1)) if (d.getDay() % 6) r.push(fmtD(d));
  return r;
}
function statHari(ids, tgl) {
  const rows = absensi.filter(a => a.tanggal === tgl && ids.includes(a.kid)).map(hitung);
  const c = s => rows.filter(h => h.status === s).length;
  const telat = c("Terlambat"), tepat = c("Tepat Waktu");
  return { total: ids.length, hadir: tepat + telat, telat, izin: c("Izin") + c("Sakit") + c("Cuti"), alpa: c("Alpa"),
           belum: Math.max(0, ids.length - rows.length), cepat: rows.filter(h => h.cepat > 0).length, menit: rows.reduce((s, h) => s + h.telat, 0) };
}
function hitungRekap(ids) {
  const r = {};
  for (const id of ids) r[id] = { tepat: 0, telat: 0, menit: 0, izin: 0, sakit: 0, cuti: 0, alpa: 0 };
  let i = 0;
  while (i < absensi.length) {
    const a = absensi[i++], x = r[a.kid];
    if (!x) continue;
    const h = hitung(a);
    if (h.status === "Tepat Waktu") x.tepat++;
    else if (h.status === "Terlambat") { x.telat++; x.menit += h.telat; }
    else if (h.status === "Izin") x.izin++; else if (h.status === "Sakit") x.sakit++;
    else if (h.status === "Cuti") x.cuti++; else x.alpa++;
  }
  return r;
}

/* ===== AJAX + JSON ===== */
async function ambilJSON(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}
async function muat(paksa = false) {
  modeServer = false;
  try { const r = await fetch("api/ping", { cache: "no-store" }); modeServer = r.ok && (await r.json()).ok === true; } catch (e) {}
  try {
    [karyawan, absensi, pengajuan] = await Promise.all(["karyawan", "absensi", "pengajuan"].map(n => ambilJSON(`data/${n}.json`)));
    infoMuat = "AJAX (JSON) OK";
  } catch (e) {
    karyawan = [{ id: 1, nama: "Admin Contoh", divisi: "HRD", jabatan: "HR", email: "admin@mail.com", role: "Admin", kuota: 12, password: "123456" }];
    absensi = []; pengajuan = []; infoMuat = "AJAX gagal (jalankan lewat server) - data contoh";
  }
  if (!modeServer) {
    if (paksa) store.del();
    else { const s = store.get(); if (s) try { ({ karyawan, absensi, pengajuan } = JSON.parse(s)); } catch (e) {} }
  }
  labelSimpan();
  const uid = Number(sessionStorage.getItem("uid"));
  me = karyawan.find(k => k.id === uid) || null;
  me ? mulai() : tampilLogin();
}

/* ===== Login / logout ===== */
function tampilLogin() { $("#app").classList.add("d-none"); $("#login").classList.remove("d-none"); }
$("#fLogin").onsubmit = e => {
  e.preventDefault();
  const u = karyawan.find(k => k.email.toLowerCase() === $("#lEmail").value.trim().toLowerCase() && k.password === $("#lPass").value);
  if (!u) { $("#lErr").textContent = "Email atau password salah."; return; }
  sessionStorage.setItem("uid", u.id); me = u; $("#lErr").textContent = ""; $("#lPass").value = ""; mulai();
};
document.querySelectorAll(".demo").forEach(b => b.onclick = () => { $("#lEmail").value = b.dataset.email; $("#lPass").value = "123456"; $("#fLogin").requestSubmit(); });
$("#btnLogout").onclick = () => { sessionStorage.removeItem("uid"); me = null; aturKamera(false); tampilLogin(); };
function mulai() {
  // Reset semua filter saat ganti akun agar tidak nyangkut di divisi tertentu
  ["#aCari", "#aTgl", "#aStatus", "#aDivisi", "#rDivisi", "#fmCari", "#fmDivisi", "#fmRole"].forEach(s => {
    if ($(s)) $(s).value = "";
  });
  $("#login").classList.add("d-none");
  $("#app").classList.remove("d-none");
  $("#simJam").value = jamKini();
  aturAkses();
  buka(me.role === "Administrator" ? "branding" : "dashboard");
}
function aturAkses() { // bangun sidebar & tampilkan elemen sesuai role
  const inisial = me.nama.trim().split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
  if ($("#headerAvatar")) $("#headerAvatar").textContent = inisial || "U";
  if ($("#headerUserName")) $("#headerUserName").textContent = me.nama;
  if ($("#headerUserRole")) $("#headerUserRole").textContent = `${me.role} • ${me.divisi}`;

  $("#nav").innerHTML = Object.keys(MENU).filter(boleh).map(v => `<button class="nav-btn" data-view="${v}">${MENU[v].j}</button>`).join("");
  document.querySelectorAll(".nav-btn").forEach(b => b.onclick = () => buka(b.dataset.view));
  document.querySelectorAll("[data-role]").forEach(el => el.classList.toggle("d-none", !el.dataset.role.split(" ").includes(me.role)));
}
function buka(v) {
  if (!boleh(v)) v = me.role === "Administrator" ? "branding" : "dashboard";
  aktif = v;
  aturKamera(v === "checkin");
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === v));
  for (const m in MENU) $("#v-" + m).classList.toggle("d-none", m !== v);
  $("#judul").textContent = MENU[v].j;
  renderSemua();
}

/* ===== Data tabel per menu (dipakai tampilan, cetak, PDF, Excel) ===== */
function dataA() {
  const ids = idScope();
  const q = ($("#aCari")?.value || "").toLowerCase();
  const t = $("#aTgl")?.value || "";
  const s = $("#aStatus")?.value || "";
  const dv = isAdmin() ? ($("#aDivisi")?.value || "") : "";
  return absensi.filter(a => ids.includes(a.kid)).map(a => ({ ...a, ...hitung(a) }))
    .filter(a => namaK(a.kid).toLowerCase().includes(q) && (!t || a.tanggal === t) && (!s || a.status === s) && (!dv || divisiK(a.kid) === dv))
    .sort((x, y) => y.tanggal.localeCompare(x.tanggal));
}
function dataP() {
  const s = $("#pStatus").value;
  return pengajuan.filter(p => (isAdmin() || p.kid === me.id) && (!s || p.status === s)).sort((a, b) => b.id - a.id);
}
function dataV() {
  const s = $("#vStatus").value;
  return pengajuan.filter(p => (isAdmin() || (divisiK(p.kid) === me.divisi && p.kid !== me.id)) && (!s || p.status === s)).sort((a, b) => b.id - a.id);
}
function dataM() {
  const q = $("#fmCari").value.toLowerCase(), dv = $("#fmDivisi").value, r = $("#fmRole").value;
  return karyawan.filter(k => (!dv || k.divisi === dv) && (!r || k.role === r) && (k.nama + k.email).toLowerCase().includes(q));
}
const D = {
  dashboard() {
    const head = ["Indikator", "Nilai"];
    if (me.role === "User") {
      const m = absensi.filter(a => a.kid === me.id).map(hitung), c = s => m.filter(h => h.status === s).length;
      return { head, rows: [["Hadir Tepat Waktu", c("Tepat Waktu")], ["Terlambat", c("Terlambat")], ["Izin", c("Izin")], ["Sakit", c("Sakit")], ["Cuti", c("Cuti")], ["Alpa", c("Alpa")], ["Sisa Kuota Cuti", me.kuota]] };
    }
    const s = statHari(idScope(), $("#dTgl").value);
    return { head, rows: [["Total Karyawan", s.total], ["Hadir", s.hadir], ["Belum Absen", s.belum], ["Terlambat", s.telat], ["Izin/Sakit/Cuti", s.izin], ["Alpa", s.alpa], ["Pulang Cepat", s.cepat], ["Total Keterlambatan", durasi(s.menit)]] };
  },
  checkin() {
    const a = absenHariIni();
    return {
      head: ["Tanggal", "Karyawan", "Masuk", "Pulang", "Status"],
      rows: a ? [[a.tanggal, me.nama, a.masuk || "-", a.pulang || "-", hitung(a).status]] : []
    };
  },
  absensi() {
    const d = dataA();
    return { head: ["Tanggal", "Karyawan", "Divisi", "Masuk", "Pulang", "Status", "Terlambat", "Pulang Cepat"], badge: 5, ids: d.map(a => a.id),
             rows: d.map(a => [a.tanggal, namaK(a.kid), divisiK(a.kid), a.masuk || "-", a.pulang || "-", a.status, durasi(a.telat), durasi(a.cepat)]) };
  },
  pengajuan() {
    const d = dataP();
    return { head: ["Karyawan", "Jenis", "Mulai", "Selesai", "Hari", "Alasan", "Status", "Diputuskan oleh"], badge: 6, ids: d.map(p => p.id),
             rows: d.map(p => [namaK(p.kid), p.jenis, p.mulai, p.selesai, p.hari, p.alasan, p.status, p.oleh || "-"]) };
  },
  approval() {
    const d = dataV();
    return { head: ["Karyawan", "Divisi", "Jenis", "Periode", "Hari", "Alasan", "Status"], badge: 6, ids: d.map(p => p.id),
             rows: d.map(p => [namaK(p.kid), divisiK(p.kid), p.jenis, p.mulai + " s/d " + p.selesai, p.hari, p.alasan, p.status]) };
  },
  report() {
    const dv = $("#rDivisi").value, ks = timScope().filter(k => !dv || k.divisi === dv), r = hitungRekap(ks.map(k => k.id));
    return { head: ["Karyawan", "Divisi", "Tepat Waktu", "Terlambat", "Total Telat", "Izin", "Sakit", "Cuti", "Alpa", "Kehadiran"], ids: ks.map(k => k.id),
      rows: ks.map(k => { const x = r[k.id], tot = x.tepat + x.telat + x.izin + x.sakit + x.cuti + x.alpa;
        return [k.nama, k.divisi, x.tepat, x.telat, durasi(x.menit), x.izin, x.sakit, x.cuti, x.alpa, (tot ? Math.round((x.tepat + x.telat) / tot * 100) : 0) + "%"]; }) };
  },
  master() {
    const d = dataM();
    return { head: ["No", "Nama", "Divisi", "Jabatan", "Email", "Role", "Kuota Cuti"], badge: 5, ids: d.map(k => k.id),
             rows: d.map((k, i) => [i + 1, k.nama, k.divisi, k.jabatan, k.email, k.role, k.kuota]) };
  },
  branding() {
    return { head: ["Pengaturan", "Nilai"], rows: [["Nama Perusahaan", brand.nama], ["Tagline", brand.sub], ["Warna Tema", brand.primary]] };
  },
  jamkerja() {
    return { head: ["Pengaturan", "Nilai"], rows: [["Jam Masuk Standar", JAM_MASUK], ["Jam Pulang Standar", JAM_PULANG]] };
  }
};
function gambarTabel(v, aksi) { // render tabel generik; aksi(id) -> html tombol (opsional)
  const d = D[v]();
  $("#h-" + v).innerHTML = "<tr>" + d.head.map(h => `<th>${esc(h)}</th>`).join("") + (aksi ? '<th class="d-print-none"></th>' : "") + "</tr>";
  $("#b-" + v).innerHTML = d.rows.map((r, i) => "<tr>" + r.map((c, j) => `<td>${j === d.badge ? `<span class="badge text-bg-${BADGE[c] || "light"}">${esc(c)}</span>` : esc(c)}</td>`).join("")
      + (aksi ? `<td class="text-end d-print-none text-nowrap">${aksi(d.ids[i])}</td>` : "") + "</tr>").join("")
    || `<tr><td colspan="${d.head.length + 1}" class="text-center text-muted">Tidak ada data</td></tr>`;
}
const btn = (fn, id, teks, kls = "primary") => `<button class="btn btn-sm btn-outline-${kls}" onclick="${fn}(${id})">${teks}</button> `;

/* ===== Render ===== */
function renderSemua() {
  if (!me) return;
  me = karyawan.find(k => k.id === me.id) || me;
  const dv = [...new Set(karyawan.map(k => k.divisi))].sort();
  ["#aDivisi", "#rDivisi", "#fmDivisi"].forEach(s => { const cur = $(s).value;
    $(s).innerHTML = '<option value="">Semua divisi</option>' + dv.map(d => `<option ${d === cur ? "selected" : ""}>${esc(d)}</option>`).join(""); });
  $("#listDivisi").innerHTML = dv.map(d => `<option value="${esc(d)}">`).join("");
  const opsiK = karyawan.filter(k => k.role !== "Administrator").map(k => `<option value="${k.id}">${esc(k.nama)}</option>`).join("");
  ["#aKid", "#pKid"].forEach(s => { const cur = $(s).value; $(s).innerHTML = opsiK; if (cur) $(s).value = cur; });
  terapkanJamKerja();
  if (boleh("dashboard")) renderDashboard();
  if (boleh("absensi")) renderAbsensi();
  if (boleh("pengajuan")) gambarTabel("pengajuan");
  if (boleh("approval")) gambarTabel("approval", id => { const p = pengajuan.find(x => x.id === id);
    if (!bolehApprove(p)) return "-";
    if (p.status === "Pending") return btn("putuskan", id + ",'Approved'", "Setujui", "success") + btn("putuskan", id + ",'Rejected'", "Tolak", "danger");
    if (!isAdmin()) return "-";
    return p.status === "Approved" ? btn("putuskan", id + ",'Rejected'", "Tolak (Override)", "danger") : btn("putuskan", id + ",'Approved'", "Setujui (Override)", "success"); });
  if (boleh("report")) gambarTabel("report");
  if (boleh("master")) gambarTabel("master", id => btn("editK", id, "Ubah") + btn("hapusK", id, "Hapus", "danger"));
}
function chartHTML(ids) {
  const hari = [...new Set(absensi.filter(a => ids.includes(a.kid)).map(a => a.tanggal))].sort().slice(-7);
  const tot = hari.map(d => absensi.filter(a => a.tanggal === d && ids.includes(a.kid)).reduce((s, a) => s + hitung(a).telat, 0));
  const m = Math.max(1, ...tot);
  return `<div class="chart-wrap"><div class="chart">${hari.map((d, i) => `<div class="bar" style="height:${tot[i] / m * 100}%"><span>${tot[i]}</span><small>${d.slice(5)}</small></div>`).join("") || '<div class="text-muted">Belum ada data</div>'}</div></div>`;
}
function renderDashboard() {
  if (!$("#dTgl").value) $("#dTgl").value = [...new Set(absensi.map(a => a.tanggal))].sort().at(-1) || hariIni();
  const kartu = arr => `<div class="row g-3 mb-3">${arr.map(([t, n, c]) => `<div class="col-6 col-md-4 col-xl-2"><div class="kartu"><div class="small text-muted">${t}</div><div class="angka ${c}">${n}</div></div></div>`).join("")}</div>`;
  let h = "";
  if (!isAdmin()) {
    const m = absensi.filter(a => a.kid === me.id).map(hitung), c = s => m.filter(x => x.status === s).length;
    h += `<h6>Performa Kehadiran Pribadi</h6>` + kartu([["Hadir Tepat Waktu", c("Tepat Waktu"), "hijau"], ["Terlambat", c("Terlambat"), "kuning"], ["Izin", c("Izin"), "biru"], ["Sakit", c("Sakit"), "biru"], ["Cuti", c("Cuti"), "biru"], ["Sisa Kuota Cuti", me.kuota, "hijau"]])
       + `<div class="panel mb-4"><h6>Keterlambatan Pribadi (menit)</h6>${chartHTML([me.id])}</div>`;
  }
  if (me.role !== "User") {
    const tgl = $("#dTgl").value, s = statHari(idScope(), tgl), pct = s.total ? Math.round(s.hadir / s.total * 100) : 0;
    h += `<h6>${isAdmin() ? "KPI Seluruh Perusahaan" : "KPI Tim Divisi " + esc(me.divisi)} <small class="text-muted">(${tgl})</small></h6>`
      + kartu([["Total Karyawan", s.total, "biru"], [`Hadir (${pct}%)`, s.hadir, "hijau"], ["Belum Absen", s.belum, "merah"], ["Terlambat", s.telat, "kuning"], ["Izin/Sakit/Cuti", s.izin, "biru"], ["Alpa", s.alpa, "merah"]])
      + `<div class="row g-3 mb-3"><div class="col-lg-7"><div class="panel"><h6>Total Keterlambatan per Hari (menit)</h6>${chartHTML(idScope())}</div></div>
         <div class="col-lg-5"><div class="panel"><h6>Exception</h6><div class="row g-2">${[["Datang Terlambat", s.telat], ["Pulang Cepat", s.cepat], ["Menit Terlambat", s.menit]].map(([t, n]) => `<div class="col-4"><div class="kartu"><div class="small text-muted">${t}</div><div class="angka biru">${n}</div></div></div>`).join("")}</div></div></div></div>`;
    if (isAdmin()) {
      let rows = "";
      const aktifK = karyawan.filter(k => k.role !== "Administrator");
      for (const dv of [...new Set(aktifK.map(k => k.divisi))].sort()) {
        const x = statHari(aktifK.filter(k => k.divisi === dv).map(k => k.id), tgl), p = n => (x.total ? Math.round(n / x.total * 100) : 0) + "%";
        rows += `<tr><td>${esc(dv)}</td><td>${x.total}</td><td>${p(x.hadir)}</td><td>${p(x.telat)}</td><td>${p(x.izin)}</td><td>${p(x.alpa)}</td><td>${x.telat + x.cepat}</td></tr>`;
      }
      h += `<div class="panel"><h6>Persentase per Divisi</h6><div class="table-responsive"><table class="table"><thead><tr><th>Divisi</th><th>Karyawan</th><th>Hadir</th><th>Telat</th><th>Izin/Sakit/Cuti</th><th>Alpa</th><th>Exception</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
    }
  }
  $("#dIsi").innerHTML = h;
}

[["#dTgl", renderDashboard], ["#aCari", renderAbsensi], ["#aTgl", renderAbsensi], ["#aStatus", renderAbsensi], ["#aDivisi", renderAbsensi],
 ["#pStatus", renderSemua], ["#vStatus", renderSemua], ["#rDivisi", renderSemua], ["#fmCari", renderSemua], ["#fmDivisi", renderSemua], ["#fmRole", renderSemua]]
  .forEach(([s, f]) => $(s).oninput = f);

/* ===== Check-In / Check-Out (User) ===== */
function absenHariIni() { return absensi.find(x => x.kid === me.id && x.tanggal === hariIni()); }

function renderCheckin() {
  $("#tglHariIni").textContent = hariIni();
  const a = absenHariIni();
  if (!a) {
    $("#ciInfo").innerHTML = `<div class="alert alert-secondary py-2 mb-0">Anda belum melakukan absensi hari ini.</div>`;
    $("#ciPreviewFoto").innerHTML = "";
    return;
  }
  const h = hitung(a);
  $("#ciInfo").innerHTML = `
    <div class="p-2 border rounded bg-light small">
      <div><strong>Status:</strong> <span class="badge text-bg-${BADGE[h.status] || "secondary"}">${esc(h.status)}</span></div>
      <div><strong>Jam Masuk:</strong> ${a.masuk || "-"} ${h.telat > 0 ? `(Telat ${durasi(h.telat)})` : ""}</div>
      <div><strong>Jam Pulang:</strong> ${a.pulang || "-"}</div>
    </div>`;
  $("#ciPreviewFoto").innerHTML = [
    a.fotoMasuk ? `<div class="col-6"><small class="text-muted d-block mb-1">Foto Masuk (${a.masuk})</small><img src="${esc(a.fotoMasuk)}" class="w-100 rounded border"></div>` : "",
    a.fotoPulang ? `<div class="col-6"><small class="text-muted d-block mb-1">Foto Pulang (${a.pulang})</small><img src="${esc(a.fotoPulang)}" class="w-100 rounded border"></div>` : ""
  ].join("");
}

function renderAbsensi() {
  renderCheckin();
  gambarTabel("absensi", id => {
    const a = absensi.find(x => x.id === id);
    let tombol = "";
    if (a?.fotoMasuk) tombol += `<button class="btn btn-sm btn-outline-secondary" onclick="lihatFoto('${esc(a.fotoMasuk)}','Foto Masuk - ${esc(namaK(a.kid))}')">Foto In</button> `;
    if (a?.fotoPulang) tombol += `<button class="btn btn-sm btn-outline-secondary" onclick="lihatFoto('${esc(a.fotoPulang)}','Foto Pulang - ${esc(namaK(a.kid))}')">Foto Out</button> `;
    if (isAdmin()) tombol += btn("editA", id, "Ubah") + btn("hapusA", id, "Hapus", "danger");
    return tombol || "-";
  });
}

const mF = new bootstrap.Modal("#mFoto");
function lihatFoto(src, judul) {
  $("#mfJudul").textContent = judul;
  $("#mfImg").src = src;
  mF.show();
}

async function prosesAbsenFoto(jenis) {
  const jam = $("#simJam").value, a = absenHariIni();
  if (!jam) return alert("Waktu absensi belum terisi.");
  if (!streamKamera) return alert("Kamera belum aktif. Pastikan izin kamera diberikan.");

  if (jenis === "masuk") {
    if (a && a.ket !== "Hadir") return alert("Hari ini berstatus " + a.ket + ", tidak perlu check-in.");
    if (a && a.masuk) return alert("Anda sudah check-in hari ini.");
  } else {
    if (!a || !a.masuk) return alert("Anda belum check-in hari ini.");
    if (a.pulang) return alert("Anda sudah check-out hari ini.");
    if (toMin(jam) < toMin(a.masuk)) return alert("Jam check-out tidak boleh lebih awal dari jam masuk.");
  }

  // Ambil frame dari video & kompres ke JPEG 320px
  const vid = $("#vidKamera"), cnv = $("#kanvasFoto");
  const w = 320, h = Math.round((vid.videoHeight / vid.videoWidth) * w) || 240;
  cnv.width = w; cnv.height = h;
  const ctx = cnv.getContext("2d");
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(vid, 0, 0, w, h);
  let fotoHasil = cnv.toDataURL("image/jpeg", 0.6);

  // Simpan sebagai file JPG jika server aktif
  if (modeServer) {
    try {
      const r = await fetch("api/upload-foto", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kid: me.id, tanggal: hariIni(), jenis, foto: fotoHasil })
      });
      const res = await r.json();
      if (res.ok) fotoHasil = res.path;
    } catch (e) {}
  }

  if (jenis === "masuk") {
    if (a) { a.masuk = jam; a.fotoMasuk = fotoHasil; }
    else absensi.push({ id: nextId(absensi), kid: me.id, tanggal: hariIni(), ket: "Hadir", masuk: jam, pulang: "", fotoMasuk: fotoHasil });
  } else {
    a.pulang = jam; a.fotoPulang = fotoHasil;
  }

  await simpan();
  renderSemua();
}

$("#btnIn").onclick = () => prosesAbsenFoto("masuk");
$("#btnOut").onclick = () => prosesAbsenFoto("pulang");

/* ===== Absensi CRUD (Admin) ===== */
const mA = new bootstrap.Modal("#mAbsensi");
function previewA() {
  const a = { ket: $("#aKet").value, masuk: $("#aMasuk").value, pulang: $("#aPulang").value };
  $("#aMasuk").disabled = $("#aPulang").disabled = a.ket !== "Hadir";
  if (a.ket !== "Hadir" || !a.masuk) { $("#aPreview").textContent = ""; return; }
  const h = hitung(a);
  $("#aPreview").textContent = `Status: ${h.status} | Terlambat: ${durasi(h.telat)} | Pulang cepat: ${durasi(h.cepat)}`;
}
["#aKet", "#aMasuk", "#aPulang"].forEach(s => $(s).oninput = previewA);
function bukaA(a) {
  $("#maJudul").textContent = a ? "Ubah Absensi" : "Tambah Absensi";
  $("#aId").value = a?.id || ""; $("#aKid").value = a?.kid || karyawan[0]?.id || "";
  $("#aTanggal").value = a?.tanggal || hariIni(); $("#aKet").value = a?.ket || "Hadir";
  $("#aMasuk").value = a?.masuk || ""; $("#aPulang").value = a?.pulang || ""; $("#aErr").textContent = ""; previewA(); mA.show();
}
const editA = id => bukaA(absensi.find(a => a.id === id));
function hapusA(id) { if (isAdmin() && confirm("Hapus data absensi ini?")) { absensi = absensi.filter(a => a.id !== id); simpan(); renderSemua(); } }
function validasiA(d) {
  if (!d.kid) return "Pilih karyawan.";
  if (!d.tanggal) return "Tanggal wajib diisi.";
  if (d.ket === "Hadir") {
    if (!d.masuk) return "Jam masuk wajib diisi untuk status Hadir.";
    if (d.pulang && toMin(d.pulang) < toMin(d.masuk)) return "Jam pulang tidak boleh lebih awal dari jam masuk.";
  }
  if (absensi.some(a => a.kid === d.kid && a.tanggal === d.tanggal && a.id !== d.id)) return "Karyawan ini sudah memiliki absensi pada tanggal tersebut.";
  return "";
}
$("#aSimpan").onclick = () => {
  if (!isAdmin()) return;
  const id = Number($("#aId").value) || 0, hadir = $("#aKet").value === "Hadir";
  const d = { id, kid: Number($("#aKid").value), tanggal: $("#aTanggal").value, ket: $("#aKet").value, masuk: hadir ? $("#aMasuk").value : "", pulang: hadir ? $("#aPulang").value : "" };
  const err = validasiA(d); if (err) { $("#aErr").textContent = err; return; }
  if (id) { const i = absensi.findIndex(a => a.id === id); d.pid = absensi[i].pid; absensi[i] = d; } else { d.id = nextId(absensi); absensi.push(d); }
  simpan(); mA.hide(); renderSemua();
};
$("#aTambah").onclick = () => bukaA(null);

/* ===== Pengajuan ketidakhadiran ===== */
const mP = new bootstrap.Modal("#mPengajuan");
function infoP() {
  const k = karyawan.find(x => x.id === (isAdmin() ? Number($("#pKid").value) : me.id)), m = $("#pMulai").value, s = $("#pSelesai").value;
  const h = m && s && s >= m ? daftarHari(m, s).length : 0;
  $("#pInfo").textContent = `Hari kerja: ${h} | Sisa kuota cuti: ${k ? k.kuota : "-"} | ` + (isAdmin() ? "Disimpan langsung berstatus Approved" : "Status awal: Pending");
}
["#pKid", "#pJenis", "#pMulai", "#pSelesai"].forEach(s => $(s).oninput = infoP);
$("#pAjukan").onclick = () => {
  $("#pKid").value = me.id; $("#pJenis").value = "Cuti"; $("#pMulai").value = $("#pSelesai").value = hariIni();
  $("#pAlasan").value = ""; $("#pErr").textContent = ""; infoP(); mP.show();
};
function setStatus(p, status, oleh) { // approve/reject + dampaknya ke kuota & absensi
  const k = karyawan.find(x => x.id === p.kid);
  if (status === "Approved") {
    if (p.jenis === "Cuti" && k.kuota < p.hari) return `Sisa kuota cuti ${k.nama} tidak cukup (${k.kuota} hari).`;
    if (p.jenis === "Cuti") k.kuota -= p.hari;
    for (const tgl of daftarHari(p.mulai, p.selesai)) {
      absensi = absensi.filter(a => !(a.kid === p.kid && a.tanggal === tgl));
      absensi.push({ id: nextId(absensi), kid: p.kid, tanggal: tgl, ket: p.jenis, masuk: "", pulang: "", pid: p.id });
    }
  } else if (p.status === "Approved") { // pembatalan persetujuan
    if (p.jenis === "Cuti") k.kuota += p.hari;
    absensi = absensi.filter(a => a.pid !== p.id);
  }
  p.status = status; p.oleh = oleh; return "";
}
$("#pSimpan").onclick = () => {
  const admin = isAdmin(), kid = admin ? Number($("#pKid").value) : me.id, k = karyawan.find(x => x.id === kid);
  const d = { id: nextId(pengajuan), kid, jenis: $("#pJenis").value, mulai: $("#pMulai").value, selesai: $("#pSelesai").value, alasan: $("#pAlasan").value.trim(), status: "Pending", oleh: "" };
  let err = "";
  if (!d.mulai || !d.selesai) err = "Tanggal mulai dan selesai wajib diisi.";
  else if (d.selesai < d.mulai) err = "Tanggal selesai tidak boleh lebih awal dari tanggal mulai.";
  else if (d.alasan.length < 3) err = "Alasan wajib diisi (minimal 3 karakter).";
  else if (!(d.hari = daftarHari(d.mulai, d.selesai).length)) err = "Periode yang dipilih hanya berisi akhir pekan.";
  else if (pengajuan.some(x => x.kid === kid && x.status !== "Rejected" && !(d.selesai < x.mulai || d.mulai > x.selesai))) err = "Periode bertabrakan dengan pengajuan lain.";
  else if (d.jenis === "Cuti" && k.kuota < d.hari) err = `Sisa kuota cuti tidak cukup (${k.kuota} hari).`;
  if (err) { $("#pErr").textContent = err; return; }
  pengajuan.push(d);
  if (admin) setStatus(d, "Approved", me.nama);
  simpan(); mP.hide(); renderSemua();
};

/* ===== Approval ===== */
function putuskan(id, status) {
  const p = pengajuan.find(x => x.id === id);
  if (!p || !bolehApprove(p)) return alert("Anda tidak berwenang atas pengajuan ini.");
  if (p.status !== "Pending" && !confirm("Ubah keputusan yang sudah ada?")) return;
  const err = setStatus(p, status, me.nama);
  if (err) return alert(err);
  simpan(); renderSemua();
}

/* ===== Master data / user management (Admin) ===== */
const mK = new bootstrap.Modal("#mKaryawan");
function bukaK(k) {
  $("#mkJudul").textContent = k ? "Ubah Karyawan" : "Tambah Karyawan";
  $("#kId").value = k?.id || ""; $("#kNama").value = k?.nama || ""; $("#kDivisi").value = k?.divisi || ""; $("#kJab").value = k?.jabatan || "";
  $("#kEmail").value = k?.email || ""; $("#kRole").value = k?.role || "User"; $("#kKuota").value = k?.kuota ?? 12; $("#kPass").value = k?.password || "";
  $("#kErr").textContent = ""; mK.show();
}
const editK = id => bukaK(karyawan.find(k => k.id === id));
function hapusK(id) {
  if (!isAdmin()) return;
  if (id === me.id) return alert("Akun yang sedang dipakai tidak dapat dihapus.");
  if (!confirm("Hapus karyawan ini beserta data absensi dan pengajuannya?")) return;
  karyawan = karyawan.filter(k => k.id !== id); absensi = absensi.filter(a => a.kid !== id); pengajuan = pengajuan.filter(p => p.kid !== id);
  simpan(); renderSemua();
}
function validasiK(d) {
  if (d.nama.length < 3) return "Nama minimal 3 karakter.";
  if (!d.divisi) return "Divisi wajib diisi.";
  if (!d.jabatan) return "Jabatan wajib diisi.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return "Format email tidak valid.";
  if (karyawan.some(k => k.email.toLowerCase() === d.email.toLowerCase() && k.id !== d.id)) return "Email sudah terdaftar.";
  if (!Number.isInteger(d.kuota) || d.kuota < 0 || d.kuota > 365) return "Kuota cuti harus bilangan bulat 0-365.";
  if (d.password.length < 6) return "Password minimal 6 karakter.";
  const lama = karyawan.find(k => k.id === d.id);
  if (lama && lama.role === "Admin" && d.role !== "Admin" && karyawan.filter(k => k.role === "Admin").length === 1) return "Minimal harus ada satu Admin.";
  return "";
}
$("#kSimpan").onclick = () => {
  if (!isAdmin()) return;
  const id = Number($("#kId").value) || 0;
  const d = { id, nama: $("#kNama").value.trim(), divisi: $("#kDivisi").value.trim(), jabatan: $("#kJab").value.trim(), email: $("#kEmail").value.trim(),
              role: $("#kRole").value, kuota: Number($("#kKuota").value), password: $("#kPass").value };
  const err = validasiK(d); if (err) { $("#kErr").textContent = err; return; }
  if (id) karyawan[karyawan.findIndex(k => k.id === id)] = d; else { d.id = nextId(karyawan); karyawan.push(d); }
  simpan(); mK.hide();
  if (id === me.id) { me = d; aturAkses(); if (!boleh(aktif)) aktif = "dashboard"; buka(aktif); } else renderSemua();
};
$("#kTambah").onclick = () => bukaK(null);

/* ===== Cetak, PDF, Excel (menu yang sedang aktif) ===== */
const FILTER = { dashboard: [["Tanggal", "#dTgl"]], checkin:[], absensi: [["Tanggal", "#aTgl"], ["Status", "#aStatus"], ["Divisi", "#aDivisi"], ["Pencarian", "#aCari"]],
  pengajuan: [["Status", "#pStatus"]], approval: [["Status", "#vStatus"]], report: [["Divisi", "#rDivisi"]], master: [["Divisi", "#fmDivisi"], ["Role", "#fmRole"], ["Pencarian", "#fmCari"]],
  jamkerja: [], branding: [] };
const waktu = () => new Date().toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" });
const infoFilter = v => [`Pengguna: ${me.nama} (${me.role})`, ...FILTER[v].filter(([, s]) => $(s).value).map(([l, s]) => l + ": " + $(s).value)];
const dataMenu = v => ({ judul: "Laporan " + MENU[v].j, info: infoFilter(v), ...D[v]() });
const namaFile = j => j.replace(/[^\w]+/g, "_") + "_" + hariIni();
$("#btnCetak").onclick = () => {
  const { judul, info } = dataMenu(aktif);
  $("#kopCetak").innerHTML = `<h4 class="mb-0">${esc(judul)}</h4><div class="small text-muted">${info.map(esc).join(" | ")} | Dicetak: ${waktu()}</div><hr>`;
  const t = document.title; document.title = judul; window.print(); document.title = t;
};
$("#btnPdf").onclick = () => {
  if (!window.jspdf) return alert("Library PDF belum termuat. Pastikan koneksi internet aktif.");
  const { judul, info, head, rows } = dataMenu(aktif);
  const doc = new window.jspdf.jsPDF({ orientation: head.length > 6 ? "landscape" : "portrait" });
  doc.setFontSize(14); doc.text(judul, 14, 16);
  doc.setFontSize(9); doc.text(info.concat("Dicetak: " + waktu()).join(" | "), 14, 22);
  doc.autoTable({ head: [head], body: rows, startY: 27, styles: { fontSize: 8 }, headStyles: { fillColor: [0, 0, 0] } });
  doc.save(namaFile(judul) + ".pdf");
};
$("#btnExcel").onclick = () => {
  if (!window.XLSX) return alert("Library Excel belum termuat. Pastikan koneksi internet aktif.");
  const { judul, info, head, rows } = dataMenu(aktif);
  const ws = XLSX.utils.aoa_to_sheet([[judul], [info.concat("Dicetak: " + waktu()).join(" | ")], [], head, ...rows]);
  ws["!cols"] = head.map((h, i) => ({ wch: Math.max(String(h).length, ...rows.map(r => String(r[i]).length)) + 2 }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, MENU[aktif].j.slice(0, 31));
  XLSX.writeFile(wb, namaFile(judul) + ".xlsx");
};

/* ===== Pengaturan Branding & Tema (Administrator) ===== */
const BRAND_KEY = "hadirin_brand_v1";
const DEFAULT_BRAND = {
  nama: "Hadirin",
  sub: "Smart Attendance System",
  logo: "img/Logo-Hadirin.jpeg", 
  primary: "#2563eb",
  soft: "#eff6ff"
};
let brand = { ...DEFAULT_BRAND };

function hexToSoft(hex) {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, 0.1)`;
}

function terapkanBrand() {
  document.documentElement.style.setProperty("--primary", brand.primary);
  document.documentElement.style.setProperty("--primary-soft", brand.soft || hexToSoft(brand.primary));
  document.title = `${brand.nama} - ${brand.sub}`;

  if ($("#brandNameLogin")) $("#brandNameLogin").textContent = brand.nama;
  if ($("#brandSubLogin")) $("#brandSubLogin").textContent = brand.sub;
  if ($("#brandNameSidebar")) {
    const el = $("#brandNameSidebar");
    el.textContent = brand.nama;
    const pjg = brand.nama.length;
    el.style.fontSize = pjg > 28 ? "0.88rem" : pjg > 16 ? "1rem" : "1.25rem";
  }

  ["#brandLogoLogin", "#brandLogoSidebar", "#bLogoPreview"].forEach(s => {
    const img = $(s);
    if (!img) return;
    if (brand.logo) { img.src = brand.logo; img.classList.remove("d-none"); }
    else { img.src = ""; img.classList.add("d-none"); }
  });
  if ($("#bLogoEmpty")) $("#bLogoEmpty").classList.toggle("d-none", !!brand.logo);
  if ($("#bNamaPreview")) $("#bNamaPreview").textContent = brand.nama;
  if ($("#bSubPreview")) $("#bSubPreview").textContent = brand.sub;

  if ($("#bNama")) $("#bNama").value = brand.nama;
  if ($("#bSub")) $("#bSub").value = brand.sub;
  if ($("#bWarna")) $("#bWarna").value = brand.primary;
}

function muatBrand() {
  try {
    const s = localStorage.getItem(BRAND_KEY);
    if (s) brand = { ...DEFAULT_BRAND, ...JSON.parse(s) };
    if (!brand.logo) brand.logo = DEFAULT_BRAND.logo;
  } catch (e) {}
  terapkanBrand();
}

document.querySelectorAll(".tema-preset").forEach(btn => {
  btn.onclick = () => {
    brand.primary = btn.dataset.p;
    brand.soft = btn.dataset.s;
    terapkanBrand();
  };
});

if ($("#bWarna")) {
  $("#bWarna").oninput = e => {
    brand.primary = e.target.value;
    brand.soft = hexToSoft(brand.primary);
    terapkanBrand();
  };
}

if ($("#bLogoFile")) {
  $("#bLogoFile").onchange = e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 1024 * 1024) return alert("Ukuran logo maksimal 1 MB.");
    const reader = new FileReader();
    reader.onload = ev => { brand.logo = ev.target.result; terapkanBrand(); };
    reader.readAsDataURL(file);
  };
}

if ($("#bSimpan")) {
  $("#bSimpan").onclick = () => {
    brand.nama = $("#bNama").value.trim() || DEFAULT_BRAND.nama;
    brand.sub = $("#bSub").value.trim() || DEFAULT_BRAND.sub;
    try { localStorage.setItem(BRAND_KEY, JSON.stringify(brand)); } catch (e) {}
    terapkanBrand();
    notif("Pengaturan branding & tema berhasil disimpan.");
  };
}

if ($("#bReset")) {
  $("#bReset").onclick = () => {
    if (!confirm("Kembalikan nama, logo, dan tema ke default Hadirin?")) return;
    brand = { ...DEFAULT_BRAND };
    try { localStorage.removeItem(BRAND_KEY); } catch (e) {}
    if ($("#bLogoFile")) $("#bLogoFile").value = "";
    terapkanBrand();
    notif("Branding dikembalikan ke default Hadirin.");
  };
}

muatBrand();

/* ===== Pengaturan Jam Kerja (Admin HR) ===== */
function terapkanJamKerja() {
  if ($("#setJamMasuk")) $("#setJamMasuk").value = JAM_MASUK;
  if ($("#setJamPulang")) $("#setJamPulang").value = JAM_PULANG;
  if ($("#jkPreviewMasuk")) $("#jkPreviewMasuk").textContent = JAM_MASUK;
  if ($("#jkPreviewPulang")) $("#jkPreviewPulang").textContent = JAM_PULANG;
  if ($("#infoJamAktif")) $("#infoJamAktif").textContent = `${JAM_MASUK} - ${JAM_PULANG}`;
}

function muatJamKerja() {
  try {
    const j = JSON.parse(localStorage.getItem(JAM_KEY));
    if (j?.masuk) JAM_MASUK = j.masuk;
    if (j?.pulang) JAM_PULANG = j.pulang;
  } catch (e) {}
  terapkanJamKerja();
}

if ($("#btnSimpanJam")) {
  $("#btnSimpanJam").onclick = () => {
    const m = $("#setJamMasuk").value;
    const p = $("#setJamPulang").value;
    if (!m || !p) return alert("Jam masuk dan jam pulang wajib diisi.");
    if (toMin(p) <= toMin(m)) return alert("Jam pulang harus lebih akhir dari jam masuk.");
    JAM_MASUK = m;
    JAM_PULANG = p;
    try { localStorage.setItem(JAM_KEY, JSON.stringify({ masuk: m, pulang: p })); } catch (e) {}
    terapkanJamKerja();
    renderSemua();
    notif(`Jam kerja seluruh divisi diperbarui (${m} - ${p}).`);
  };
}

if ($("#btnResetJam")) {
  $("#btnResetJam").onclick = () => {
    if (!confirm("Kembalikan jam kerja ke default (08:00 - 17:00)?")) return;
    JAM_MASUK = "08:00";
    JAM_PULANG = "17:00";
    try { localStorage.removeItem(JAM_KEY); } catch (e) {}
    terapkanJamKerja();
    renderSemua();
    notif("Jam kerja dikembalikan ke default (08:00 - 17:00).");
  };
}

muatJamKerja();

muat();