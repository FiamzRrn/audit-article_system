'use strict';

// Artikel fixture site-a #105-#108.
//   #105 turunan #104 dengan sinonim -> pasangan kanibalisasi (MERGE ke #104)
//   #106 strategi content marketing  -> OPTIMIZE P2 (meta description hilang, gambar tanpa alt, tanpa FAQ)
//   #107 audit teknis website        -> CRITICAL FIX (tanpa H1) + orphan_in_wordpress (tidak ada di generator)
//   #108 audit kecepatan website     -> CRITICAL FIX (halaman live 404)

const a104 = require('./articles-1')[104];

// ---------------------------------------------------------------------------
// #105: spin variasi dari #104 (penggantian sinonim kata per kata)
// ---------------------------------------------------------------------------

const SYNONYMS = {
  profesional: 'unggulan',
  bisnis: 'usaha',
  pelanggan: 'klien',
  halaman: 'laman',
  konten: 'materi',
  situs: 'website',
  tautan: 'link',
  kami: 'kita',
  audit: 'pemeriksaan',
  strategi: 'rencana',
  transparan: 'terbuka',
  mengukur: 'menilai',
  meningkatkan: 'menaikkan',
  peningkatan: 'kenaikan',
  bulanan: 'periodik',
  'dua mingguan': 'setiap dua pekan',
  'setiap proyek': 'tiap proyek',
  'riset kata kunci': 'penelitian kata kunci',
  'berbasis data': 'berdasarkan data',
  'pemilik bisnis': 'pemilik usaha',
  menyeluruh: 'menyeluruh',
};

function matchCase(source, replacement) {
  if (/^[A-Z]/.test(source)) return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  return replacement;
}

const SYN_KEYS = Object.keys(SYNONYMS).sort((a, b) => b.length - a.length);
const SYN_RE = new RegExp(`\\b(${SYN_KEYS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'gi');

function spinText(text) {
  return String(text || '').replace(SYN_RE, (m) => {
    const rep = SYNONYMS[m.toLowerCase()];
    return rep ? matchCase(m, rep) : m;
  });
}

// Ganti sinonim hanya pada teks yang tampil; href/src (URL) tidak disentuh.
function spinHtml(html) {
  return String(html || '').split(/(<a\b[^>]*>|<img\b[^>]*>)/i).map((part) => {
    if (/^<(a|img)\b/i.test(part)) {
      return part.replace(/\b(alt|title)="([^"]*)"/gi, (m, attr, val) => `${attr}="${spinText(val)}"`);
    }
    return spinText(part);
  }).join('');
}

const article105 = {
  id: 105,
  slug: 'jasa-seo-jakarta-profesional-umkm',
  title: 'Jasa SEO Jakarta Profesional untuk UMKM',
  seoTitle: 'Jasa SEO Jakarta Profesional untuk UMKM',
  keyword: 'jasa seo jakarta',
  metaDescription: 'Jasa SEO Jakarta profesional untuk UMKM membantu bisnis kecil naik ke halaman pertama Google. Simak paket, proses kerja, dan hasil yang bisa diukur.',
  excerpt: 'Jasa SEO Jakarta profesional untuk UMKM dengan paket terjangkau dan laporan bulanan.',
  categoryId: 2,
  tagIds: [11, 12, 13],
  daysAgo: 30,
  minute: 35,
  featuredMediaId: 505,
  image: '/wp-content/uploads/2025/11/jasa-seo-jakarta-profesional-umkm.webp',
  imageAlt: 'Konsultan jasa SEO Jakarta profesional untuk UMKM',
  images: ['/wp-content/uploads/2025/11/jasa-seo-jakarta-profesional-umkm.webp'],
  faq: a104.faq.map((f) => ({ q: spinText(f.q), a: spinText(f.a) })),
  bodyHtml: spinHtml(a104.bodyHtml.replace(
    '/wp-content/uploads/2025/11/jasa-seo-jakarta-profesional.webp',
    '/wp-content/uploads/2025/11/jasa-seo-jakarta-profesional-umkm.webp'
  )),
};

// ---------------------------------------------------------------------------
// #106: strategi content marketing (tanpa meta description & FAQ, gambar tanpa alt)
// ---------------------------------------------------------------------------

const article106 = {
  id: 106,
  slug: 'strategi-content-marketing',
  title: 'Strategi Content Marketing untuk Bisnis di Tahun 2026',
  seoTitle: 'Strategi Content Marketing untuk Bisnis di Tahun 2026',
  keyword: 'strategi content marketing',
  metaDescription: '',
  excerpt: 'Panduan menyusun strategi content marketing yang selaras dengan tujuan bisnis dan mudah diukur.',
  categoryId: 3,
  tagIds: [15, 18],
  daysAgo: 31,
  minute: 20,
  featuredMediaId: 506,
  image: '/wp-content/uploads/2025/11/strategi-content-marketing.webp',
  imageAlt: 'Ilustrasi strategi content marketing untuk bisnis',
  images: ['/wp-content/uploads/2025/11/strategi-content-marketing.webp', '/wp-content/uploads/2025/11/content-marketing-pilar.webp'],
  schema: ['article', 'breadcrumb'],
  bodyHtml: `
<p>Strategi content marketing adalah rencana terstruktur untuk membuat, mendistribusikan, dan mengukur konten yang menarik calon pelanggan. Tanpa perencanaan yang jelas, tim sering menghabiskan waktu menulis artikel yang tidak pernah dibaca audiens target.</p>
<p>Survei industri pada 2025 menunjukkan sekitar 71% pemasar merasa konten mereka belum selaras dengan tahap perjalanan pelanggan. Temuan ini menegaskan pentingnya kerangka kerja yang menghubungkan tujuan bisnis dengan topik yang dicari audiens.</p>
<figure><img src="/wp-content/uploads/2025/11/content-marketing-pilar.webp" width="1200" height="675" loading="lazy"><figcaption>Pilar konten harus dipetakan ke funnel penjualan.</figcaption></figure>
<h2>Apa Itu Strategi Content Marketing?</h2>
<p>Strategi content marketing mencakup pilihan format, topik, saluran distribusi, dan cara mengukur keberhasilan. Dokumen strategi yang baik biasanya memuat persona audiens, pilar topik, kalender terbit, dan pembagian tugas tim.</p>
<p>Dokumen tersebut tidak harus tebal. Yang terpenting, setiap keputusan editorial dapat dirujuk kembali ke tujuan bisnis yang ingin dicapai dalam dua belas bulan ke depan.</p>
<p>Manfaat utama strategi yang matang adalah konsistensi pesan di seluruh saluran. Calon pelanggan yang melihat artikel, surel, dan unggahan media sosial yang selaras lebih cepat memahami nilai produk atau layanan yang ditawarkan.</p>
<p>Dengan strategi yang terdokumentasi, anggota tim baru dapat langsung memahami nada tulisan dan topik yang menjadi prioritas perusahaan.</p>
<h2>Menentukan Pilar Topik dan Persona</h2>
<p>Mulailah dengan mendefinisikan tiga hingga lima pilar topik yang dekat dengan layanan utama bisnis. Setiap pilar kemudian diturunkan menjadi pertanyaan yang sering diajukan calon pelanggan.</p>
<p>Persona audiens membantu penulis memilih gaya bahasa dan contoh yang relevan. Untuk pasar Indonesia, sertakan konteks lokal seperti mata uang rupiah, kebiasaan belanja, dan jam sibuk layanan.</p>
<p>Libatkan tim penjualan saat memilih pilar topik karena mereka paling sering mendengar pertanyaan calon pembeli. Catat keberatan yang berulang dan jadikan bahan untuk artikel berikutnya.</p>
<h2>Format Konten yang Efektif</h2>
<p>Setiap format memiliki peran berbeda dalam perjalanan pelanggan. Gunakan daftar berikut sebagai panduan awal saat menyusun kalender konten.</p>
<ul>
<li>Artikel panduan untuk menjawab pertanyaan tahap awal.</li>
<li>Studi kasus untuk menunjukkan bukti hasil kepada calon pembeli.</li>
<li>Video pendek untuk memperkenalkan fitur dan cara pakai.</li>
<li>Buletin surel untuk menjaga hubungan dengan pelanggan lama.</li>
<li>Halaman perbandingan untuk membantu keputusan pembelian.</li>
</ul>
<p>Jangan memaksakan semua format sekaligus. Mulailah dengan dua format yang paling dikuasai tim, lalu tambahkan format lain setelah alur kerja terbukti berjalan stabil.</p>
<p>Konsistensi kualitas lebih penting daripada frekuensi terbit yang tinggi namun melelahkan tim.</p>
<h2>Cara Mengukur Keberhasilan</h2>
<p>Ukur konten dengan metrik yang dekat dengan pendapatan. Trafik halaman, pendaftaran surel, permintaan penawaran, dan biaya akuisisi pelanggan lebih informatif dibandingkan jumlah tayangan media sosial.</p>
<p>Tinjau laporan setiap bulan dan hentikan format yang tidak menghasilkan dalam tiga siklus berturut-turut. Alihkan sumber daya ke topik yang terbukti mendatangkan calon pelanggan.</p>
<p>Gunakan dasbor sederhana yang menampilkan trafik organik, konversi, dan pendapatan per artikel. Dasbor ini membantu rapat bulanan berfokus pada keputusan, bukan sekadar angka.</p>
<h2>Kesalahan Umum yang Perlu Dihindari</h2>
<p>Banyak tim menerbitkan konten tanpa memeriksa apakah topik tersebut sudah dibahas pesaing dengan lebih lengkap. Akibatnya, artikel baru sulit bersaing di halaman pertama hasil pencarian.</p>
<p>Kesalahan lain adalah menulis untuk mesin pencari tanpa memikirkan kebutuhan pembaca. Konten yang hanya mengulang kata kunci cenderung cepat kehilangan peringkat setelah pembaruan algoritma.</p>
<p>Selain itu, hindari menerbitkan banyak artikel serupa dalam waktu berdekatan karena dapat memicu kanibalisasi kata kunci. Gabungkan topik yang mirip menjadi satu panduan lengkap.</p>
<h2>Menghubungkan Konten dengan SEO</h2>
<p>Konten dan optimasi pencarian sebaiknya dikelola oleh tim yang saling berbagi data. Untuk menyelaraskan keduanya, pahami langkah audit di <a href="/audit-teknis-website/">audit teknis website</a> dan pelajari <a href="/konsultan-seo-jakarta-panduan-lengkap/">konsultan SEO Jakarta</a> yang kami tulis sebelumnya.</p>
<p>Sebagai referensi, baca <a href="https://example.org/laporan-content-marketing-2025" rel="noopener">laporan pemasaran konten</a> dan panduan di <a href="https://example.com/panduan-kalender-konten" rel="noopener nofollow">portal panduan</a>, lalu kenali <a href="/tentang-kami/">tim redaksi kami</a>.</p>
<h2>Langkah Implementasi Selama 90 Hari</h2>
<p>Pada tiga puluh hari pertama, lakukan audit konten lama dan kelompokkan berdasarkan performa. Hapus atau gabungkan halaman yang tumpang tindih agar otoritas topik tidak terpecah.</p>
<p>Pada tiga puluh hari berikutnya, terbitkan konten baru sesuai kalender dan bangun tautan internal ke halaman layanan utama. Hari terakhir dipakai untuk meninjau data dan menetapkan prioritas kuartal berikutnya.</p>
<p>Tetapkan penanggung jawab untuk setiap pilar topik, termasuk jadwal terbit dan anggaran produksi. Tanpa pemilik yang jelas, kalender konten mudah tertunda.</p>
<p>Setelah kuartal pertama selesai, bandingkan hasil dengan target awal dan catat pelajaran penting untuk tim. Evaluasi berkala membantu strategi tetap relevan ketika perilaku audiens atau kebijakan platform berubah.</p>
<p>Terakhir, bagikan ringkasan hasil kepada seluruh tim penjualan dan layanan pelanggan. Konten yang berhasil biasanya terjawab dari pertanyaan nyata yang sering diterima tim di lapangan. Catat juga keputusan yang diambil agar evaluasi kuartal berikutnya lebih cepat.</p>
`,
};

// ---------------------------------------------------------------------------
// #107: audit teknis website (tanpa H1, tidak ada baris di generator)
// ---------------------------------------------------------------------------

const article107 = {
  id: 107,
  slug: 'audit-teknis-website',
  title: 'Audit Teknis Website: Panduan Lengkap untuk Pemilik Bisnis',
  seoTitle: 'Audit Teknis Website: Panduan Lengkap untuk Pemilik Bisnis',
  keyword: 'audit teknis website',
  metaDescription: 'Audit teknis website adalah pemeriksaan menyeluruh atas kecepatan, indeksasi, dan struktur halaman. Pelajari cara melakukannya langkah demi langkah.',
  excerpt: 'Panduan lengkap audit teknis website untuk pemilik bisnis yang ingin memperbaiki peringkat.',
  categoryId: 2,
  tagIds: [16, 11],
  daysAgo: 32,
  minute: 30,
  h1: null,
  featuredMediaId: 507,
  image: '/wp-content/uploads/2025/11/audit-teknis-website.webp',
  imageAlt: 'Ilustrasi audit teknis website dengan daftar temuan',
  images: ['/wp-content/uploads/2025/11/audit-teknis-website.webp'],
  generator: null,
  faq: [
    {
      q: 'Apa saja yang diperiksa dalam audit teknis website?',
      a: 'Audit teknis website memeriksa status HTTP, indeksasi, kecepatan halaman, struktur heading, data terstruktur, dan tautan internal yang rusak.',
    },
    {
      q: 'Apakah audit teknis cukup dilakukan sekali?',
      a: 'Sebaiknya audit diulang setiap enam bulan atau setelah pembaruan besar pada tema, plugin, dan struktur URL situs.',
    },
    {
      q: 'Siapa yang sebaiknya melakukan audit teknis website?',
      a: 'Pemilik bisnis dapat memulai dengan alat gratis, namun situs besar sebaiknya diperiksa oleh spesialis SEO teknis.',
    },
  ],
  bodyHtml: `
<p>Audit teknis website adalah pemeriksaan menyeluruh terhadap kondisi teknis halaman agar mudah dirayapi dan dipahami mesin pencari. Proses ini mencakup pemeriksaan server, struktur HTML, kecepatan, dan tautan internal.</p>
<p>Menurut data industri pada 2025, sekitar 38% situs bisnis memiliki setidaknya satu masalah indeksasi yang tidak disadari pemiliknya. Masalah tersebut mulai dari tag canonical ganda, halaman duplikat, hingga tautan internal yang mengarah ke alamat rusak.</p>
<p>Pemilik bisnis sering kali hanya berfokus pada kata kunci dan konten baru. Padahal, masalah teknis kecil yang dibiarkan dapat menahan halaman terbaik di posisi yang jauh dari harapan.</p>
<figure><img src="/wp-content/uploads/2025/11/audit-teknis-website.webp" alt="Ilustrasi audit teknis website dengan daftar temuan" width="1200" height="675" loading="lazy"><figcaption>Setiap temuan audit diberi prioritas berdasarkan dampaknya.</figcaption></figure>
<h2>Apa Saja yang Diperiksa dalam Audit Teknis?</h2>
<p>Audit teknis website memeriksa lima area utama yang saling terkait. Gunakan daftar berikut sebagai kerangka kerja saat memeriksa situs Anda sendiri.</p>
<ul>
<li>Status HTTP dan pengalihan berantai yang memperlambat perayapan.</li>
<li>Tag canonical, robots, dan kualitas sitemap XML.</li>
<li>Kecepatan halaman dan stabilitas tata letak di perangkat seluler.</li>
<li>Struktur heading serta data terstruktur JSON-LD.</li>
<li>Tautan internal yang rusak dan gambar tanpa atribut alt.</li>
</ul>
<p>Kelima area tersebut dipilih karena paling sering menjadi penyebab utama penurunan peringkat pada situs bisnis berukuran kecil hingga menengah.</p>
<h2>Cara Melakukan Audit Teknis Langkah demi Langkah</h2>
<p>Mulailah dengan merayapi situs menggunakan alat crawling sederhana. Catat halaman yang mengembalikan status 404, 500, atau pengalihan berulang karena temuan tersebut paling cepat memengaruhi perayapan.</p>
<p>Selanjutnya, periksa laporan indeks di Google Search Console. Halaman yang berstatus ditemukan tetapi belum diindeks biasanya membutuhkan tautan internal tambahan atau perbaikan kualitas konten.</p>
<p>Setelah crawl selesai, kelompokkan temuan berdasarkan jenis dan halaman agar perbaikan dapat dikerjakan dalam satu sprint bersama tim pengembang.</p>
<h3>Memeriksa Kecepatan Halaman</h3>
<p>Gunakan data lapangan Core Web Vitals untuk melihat pengalaman pengunjung nyata. Fokus pada Largest Contentful Paint, Interaction to Next Paint, dan Cumulative Layout Shift sebelum menyentuh detail kecil lainnya.</p>
<p>Selain metrik lapangan, gunakan data laboratorium untuk menguji dampak setiap perubahan sebelum diterapkan ke seluruh situs.</p>
<h2>Prioritas Perbaikan Berdasarkan Dampak</h2>
<p>Tidak semua temuan harus diperbaiki sekaligus. Dahulukan masalah yang menghalangi indeksasi, lalu perbaiki kecepatan halaman, dan terakhir rapikan detail metadata.</p>
<p>Buat tabel prioritas berisi temuan, halaman terdampak, perkiraan usaha, dan dampak terhadap trafik. Tabel ini memudahkan komunikasi dengan tim pengembang maupun manajemen.</p>
<p>Perbaikan yang membutuhkan waktu lama sebaiknya dipecah menjadi beberapa tugas kecil dengan target mingguan yang terukur.</p>
<h2>Alat yang Membantu Proses Audit</h2>
<p>Anda dapat memakai kombinasi alat gratis dan berbayar untuk merayapi situs. Pastikan alat tersebut dapat mengekspor daftar tautan rusak, halaman tipis, dan judul duplikat dalam format yang mudah dianalisis.</p>
<p>Bandingkan hasil beberapa alat karena setiap perayap memiliki cara berbeda dalam menafsirkan aturan robots. Untuk referensi tambahan, kunjungi <a href="https://example.org/daftar-periksa-teknis" rel="noopener">daftar periksa teknis</a> dan panduan di <a href="https://example.com/panduan-indeksasi" rel="noopener nofollow">portal panduan indeksasi</a>.</p>
<p>Dokumentasikan setiap temuan beserta tangkapan layar dan tautan halaman agar pengembang dapat mereproduksi masalah dengan cepat.</p>
<p>Jika Anda membutuhkan kerangka optimasi yang lebih luas, baca <a href="/konsultan-seo-jakarta-panduan-lengkap/">konsultan SEO Jakarta</a>, pelajari <a href="/strategi-content-marketing/">strategi content marketing</a>, dan kenali <a href="/tentang-kami/">tim redaksi kami</a>.</p>
<h2>Kapan Audit Teknis Perlu Diulang?</h2>
<p>Audit ulang diperlukan setelah pembaruan besar tema atau migrasi URL. Selain itu, jadwalkan pemeriksaan rutin setiap enam bulan agar masalah kecil tidak menumpuk menjadi kerusakan besar.</p>
<p>Simpan hasil setiap audit dalam satu dokumen agar tim dapat membandingkan kondisi sebelum dan sesudah perbaikan. Riwayat temuan juga membantu saat menjelaskan dampak pekerjaan kepada pemangku kepentingan.</p>
<p>Libatkan tim pengembang dan pemasaran dalam rapat tinjauan agar rekomendasi audit langsung masuk ke rencana kerja berikutnya.</p>
<p>Dengan proses yang konsisten, audit teknis menjadi kebiasaan yang menjaga kesehatan situs dalam jangka panjang.</p>
<p>Untuk situs yang baru selesai dimigrasikan, lakukan audit tambahan pada minggu pertama setelah peluncuran. Periksa pengalihan URL lama, peta situs baru, dan tautan internal yang mungkin masih mengarah ke alamat sebelumnya.</p>
<p>Selain itu, siapkan daftar periksa sederhana yang dapat dijalankan tim internal setiap bulan. Daftar periksa tersebut cukup memuat sepuluh hingga lima belas butir pemeriksaan utama agar tidak membebani pekerjaan rutin.</p>
`,
};

// ---------------------------------------------------------------------------
// #108: halaman live 404
// ---------------------------------------------------------------------------

const article108 = {
  id: 108,
  slug: 'audit-kecepatan-website-toko-online',
  title: 'Audit Kecepatan Website untuk Toko Online',
  seoTitle: 'Audit Kecepatan Website untuk Toko Online',
  keyword: 'layanan audit kecepatan website',
  metaDescription: 'Layanan audit kecepatan website untuk toko online membantu menemukan penyebab halaman lambat dan menyusun prioritas perbaikan yang tepat.',
  excerpt: 'Layanan audit kecepatan website untuk toko online yang sedang mengalami penurunan konversi.',
  categoryId: 4,
  tagIds: [17, 16],
  daysAgo: 33,
  minute: 50,
  featuredMediaId: 508,
  image: '/wp-content/uploads/2025/11/audit-kecepatan-website.webp',
  imageAlt: 'Ilustrasi audit kecepatan website untuk toko online',
  images: ['/wp-content/uploads/2025/11/audit-kecepatan-website.webp'],
  live: { status: 404 },
  bodyHtml: `
<p>Layanan audit kecepatan website untuk toko online membantu pemilik usaha menemukan penyebab halaman lambat dan menyusun prioritas perbaikan yang tepat sasaran.</p>
<p>Tim kami menganalisis data lapangan Core Web Vitals, berat halaman, serta kualitas hosting yang Anda gunakan saat ini. Hasilnya disajikan dalam laporan ringkas yang mudah dipahami tim teknis maupun manajemen.</p>
<h2>Kenapa Kecepatan Penting untuk Toko Online</h2>
<p>Setiap tambahan waktu muat satu detik dapat menurunkan tingkat konversi secara signifikan, terutama pada pengunjung yang membuka toko dari jaringan seluler.</p>
`,
};

module.exports = { 105: article105, 106: article106, 107: article107, 108: article108 };
