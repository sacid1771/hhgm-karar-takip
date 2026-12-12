// Seçim listeleri: ayarlar/kararTakip belgesinde tutulur, yönetici düzenler
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db, state, $, $$, esc, yoneticiMi, guncellemeIzi, mesajGoster, gunlukYaz } from "./core.js";

export const LISTE_TANIMLARI = [
  { ad: "mevzuatTurleri", etiket: "Mevzuat türleri" },
  { ad: "hukumTurleri", etiket: "Hüküm türleri", ipucu: "Analizin temel ekseni; 8–12 maddeyle sınırlı tutun." },
  { ad: "gerekceTipleri", etiket: "YD / iptal gerekçe tipleri", ipucu: "Ana unsur – alt başlık biçiminde." },
  { ad: "sonuclar", etiket: "Karar sonuçları" },
  { ad: "asamaTurleri", etiket: "Dava aşamaları" },
  { ad: "merciler", etiket: "Karar mercileri" },
  { ad: "davaDurumlari", etiket: "Dava durumları" },
  { ad: "hukukcular", etiket: "Davayı takip eden hukukçular" }
];

export const VARSAYILAN_LISTELER = {
  mevzuatTurleri: ["Kanun", "Cumhurbaşkanlığı Kararnamesi", "Cumhurbaşkanı Kararı", "Yönetmelik", "Tebliğ", "Genelge", "Yönerge", "Diğer"],
  hukumTurleri: [
    "Tanım", "Yetki / görev", "Ruhsat-lisans-izin şartı", "Faaliyet kısıtlaması / yasak",
    "Yaptırım / idari para cezası", "Ücret-tarife-mali yükümlülük", "Personel hak ve yükümlülükleri",
    "Bildirim / kayıt yükümlülüğü", "Usul-süre hükmü", "Geçiş hükmü", "Diğer"
  ],
  gerekceTipleri: [
    "Yetki – Kanuni dayanak yokluğu", "Yetki – Yetki aşımı", "Yetki – Kanunla düzenlenmesi gereken konu",
    "Şekil – Görüş / Danıştay incelemesi alınmaması", "Şekil – Yayım-yürürlük usulü",
    "Sebep – İhtiyacın / maddi olayın ortaya konmaması",
    "Konu – Normlar hiyerarşisine aykırılık", "Konu – Hukuki belirlilik", "Konu – Ölçülülük", "Konu – Eşitlik",
    "Konu – Kazanılmış hak / geriye yürüme", "Konu – Temel hakkın yönetmelikle sınırlanması",
    "Maksat – Kamu yararı dışı amaç", "Diğer"
  ],
  sonuclar: ["Lehe (ret / onama)", "Aleyhe (YD / iptal / bozma)", "Kısmen", "Yorumlu ret", "Karar verilmesine yer olmadığı", "Derdest"],
  asamaTurleri: ["YD kararı", "YD itiraz", "Esas karar", "Üst mahkeme (temyiz / İDDK)", "AYM"],
  merciler: [
    "Danıştay 10. Dairesi", "Danıştay 15. Dairesi", "Danıştay 2. Dairesi", "Danıştay 8. Dairesi",
    "Danıştay İdari Dava Daireleri Kurulu", "İdare Mahkemesi", "Bölge İdare Mahkemesi", "Anayasa Mahkemesi"
  ],
  davaDurumlari: ["Derdest", "YD aşamasında", "Karara çıktı", "Temyizde", "Kesinleşti"],
  hukukcular: []
};

export async function listeleriYukle() {
  const l = {};
  for (const k of Object.keys(VARSAYILAN_LISTELER)) l[k] = [...VARSAYILAN_LISTELER[k]];

  // Eski iş takip uygulamasının mevzuat türleri listesi varsa onu kullan
  try {
    const g = await getDoc(doc(db, "ayarlar", "genel"));
    if (g.exists() && Array.isArray(g.data().turler) && g.data().turler.length) l.mevzuatTurleri = [...g.data().turler];
  } catch (_) { /* yoksa varsayılan kalır */ }

  try {
    const s = await getDoc(doc(db, "ayarlar", "kararTakip"));
    if (s.exists()) {
      const v = s.data();
      for (const k of Object.keys(VARSAYILAN_LISTELER)) if (Array.isArray(v[k]) && v[k].length) l[k] = [...v[k]];
    }
  } catch (_) { /* ilk kurulumda belge yoktur */ }

  state.listeler = l;
  return l;
}

export async function ayarlarSayfasi() {
  const icerik = $("#icerik");
  if (!yoneticiMi()) { icerik.innerHTML = `<section class="sayfa"><p class="bilgi">Bu sayfa yalnızca yöneticilere açıktır.</p></section>`; return; }
  if (!state.listeler) await listeleriYukle();

  icerik.innerHTML = `
    <section class="sayfa">
      <div class="baslik-satiri"><h2>Seçim listeleri</h2></div>
      <p class="bilgi">Her satır bir seçenektir. Sırayı değiştirmek için satırları taşıyın. Bir seçeneği silmek geçmiş kayıtları etkilemez; eski kayıtlar o değeri korur.</p>
      <form id="listeForm" class="liste-form">
        ${LISTE_TANIMLARI.map((t) => `
          <label class="alan genis">
            <span>${esc(t.etiket)}</span>
            <textarea name="${t.ad}" rows="${Math.max(4, Math.min(14, (state.listeler[t.ad] || []).length + 1))}">${esc((state.listeler[t.ad] || []).join("\n"))}</textarea>
            ${t.ipucu ? `<small>${esc(t.ipucu)}</small>` : ""}
          </label>`).join("")}
        <p id="sayfaMesaj" class="hata"></p>
        <div><button type="submit" class="birincil">Listeleri kaydet</button></div>
      </form>
    </section>`;

  $("#listeForm").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const veri = {};
    for (const t of LISTE_TANIMLARI) {
      veri[t.ad] = (fd.get(t.ad) || "").toString().split("\n").map((s) => s.trim()).filter(Boolean);
    }
    try {
      await setDoc(doc(db, "ayarlar", "kararTakip"), { ...veri, ...guncellemeIzi() }, { merge: true });
      Object.assign(state.listeler, veri);
      gunlukYaz("guncelleme", "ayarlar", "kararTakip", "Seçim listeleri güncellendi");
      mesajGoster("Listeler kaydedildi.", false);
    } catch (err) {
      mesajGoster("Kaydedilemedi: " + err.message);
    }
  };
}
