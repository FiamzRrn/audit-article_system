'use strict';

// Artikel fixture site-a #101-#104.
// Setiap artikel dirancang untuk memicu hasil audit tertentu:
//   #101 konsultan seo jakarta  -> HEALTHY (semua check lolos)
//   #102 tips seo               -> PRUNE (thin content ~150 kata)
//   #103 cara meningkatkan ...  -> CRITICAL FIX (artefak AI, markdown mentah, link internal rusak)
//   #104 jasa seo jakarta       -> OPTIMIZE P2 (pasangan kanibal dengan #105)

const article101 = {
  id: 101,
  slug: 'konsultan-seo-jakarta-panduan-lengkap',
  title: 'Konsultan SEO Jakarta: Panduan Harga dan Cara Kerja',
  seoTitle: 'Konsultan SEO Jakarta: Panduan Harga dan Cara Kerja',
  keyword: 'konsultan seo jakarta',
  metaDescription: 'Konsultan SEO Jakarta adalah layanan optimasi mesin pencari untuk bisnis lokal. Pelajari cara kerja, komponen harga, dan tips memilih agensi.',
  excerpt: 'Panduan lengkap memahami konsultan SEO Jakarta, mulai dari cara kerja, komponen harga, hingga langkah audit teknis.',
  categoryId: 2,
  tagIds: [11, 12, 13],
  daysAgo: 26,
  minute: 15,
  featuredMediaId: 501,
  image: '/wp-content/uploads/2025/11/konsultan-seo-jakarta.webp',
  imageAlt: 'Konsultan SEO Jakarta menyusun strategi kata kunci untuk bisnis lokal',
  images: ['/wp-content/uploads/2025/11/konsultan-seo-jakarta.webp'],
  faq: [
    {
      q: 'Berapa lama hasil optimasi mulai terlihat?',
      a: 'Perubahan peringkat biasanya mulai terlihat dalam 8 hingga 12 minggu setelah perbaikan teknis dan konten dijalankan secara konsisten.',
    },
    {
      q: 'Apakah bisnis lokal kecil tetap membutuhkan optimasi?',
      a: 'Ya, bisnis lokal tetap membutuhkan optimasi dasar agar profil bisnis dan halaman layanan mudah ditemukan calon pelanggan di sekitar lokasi.',
    },
    {
      q: 'Bagaimana cara mengukur keberhasilan strategi?',
      a: 'Ukur peringkat kata kunci, trafik organik, jumlah prospek dari formulir, dan pendapatan yang berasal dari saluran pencarian setiap bulan.',
    },
  ],
  bodyHtml: `
<p>Konsultan SEO Jakarta adalah layanan optimasi mesin pencari yang membantu bisnis lokal menempati halaman pertama Google untuk kata kunci yang relevan dengan wilayah Jakarta. Tanpa strategi yang tepat, halaman layanan Anda mudah tenggelam di antara puluhan pesaing yang menargetkan kata kunci sama.</p>
<p>Menurut data riset pencarian lokal pada 2024, sekitar 46% pencarian di Google memiliki niat mencari bisnis di sekitar lokasi pengguna. Angka tersebut menunjukkan bahwa halaman yang dioptimasi dengan benar masih menjadi pintu masuk utama pelanggan baru.</p>
<figure><img src="/wp-content/uploads/2025/11/konsultan-seo-jakarta.webp" alt="Konsultan SEO Jakarta menyusun strategi kata kunci untuk bisnis lokal" width="1200" height="675" loading="lazy"><figcaption>Tim SEO menyusun peta kata kunci sebelum optimasi halaman.</figcaption></figure>
<h2>Mengapa Konsultan SEO Jakarta Penting untuk Bisnis Lokal</h2>
<p>Persaingan kata kunci komersial di Jakarta sangat ketat karena banyak agensi menargetkan istilah yang sama. Optimasi yang dikelola dengan benar membantu Anda memahami kata kunci mana yang mendatangkan calon pelanggan, bukan sekadar pengunjung.</p>
<p>Optimasi lokal juga mencakup profil bisnis di Google, konsistensi nama dan alamat, serta ulasan pelanggan. Ketiga faktor tersebut saling menguatkan dan memperbesar peluang halaman Anda muncul di hasil pencarian berbasis lokasi.</p>
<p>Pemilik bisnis di Jakarta juga perlu membedakan antara optimasi untuk halaman layanan dan optimasi untuk artikel informasi. Halaman layanan mengejar kata kunci transaksional, sedangkan artikel informasi menjawab pertanyaan calon pelanggan di tahap awal.</p>
<h2>Komponen Harga Konsultan SEO Jakarta yang Wajar</h2>
<p>Harga konsultan SEO Jakarta sangat bervariasi, mulai dari paket bulanan hingga proyek sekali jalan. Agar tidak membayar terlalu mahal, pahami komponen biaya berikut sebelum menandatangani kontrak kerja sama.</p>
<ul>
<li>Audit teknis awal untuk menemukan masalah indeksasi dan kecepatan halaman.</li>
<li>Riset kata kunci dan pemetaan konten ke tahap perjalanan pelanggan.</li>
<li>Optimasi on-page pada judul, meta description, heading, dan tautan internal.</li>
<li>Pembuatan konten baru atau pembaruan artikel lama yang sudah tayang.</li>
<li>Laporan bulanan berisi peringkat, trafik organik, dan rekomendasi tindak lanjut.</li>
</ul>
<p>Paket bulanan umumnya mencakup laporan perkembangan dan sesi konsultasi rutin. Proyek sekali jalan cocok untuk bisnis yang sudah memiliki tim konten internal.</p>
<table>
<thead><tr><th>Paket.</th><th>Cakupan pekerjaan.</th><th>Cocok untuk.</th></tr></thead>
<tbody>
<tr><td>Dasar.</td><td>Audit dan optimasi on-page.</td><td>Bisnis lokal baru.</td></tr>
<tr><td>Menengah.</td><td>On-page, konten, dan tautan.</td><td>UMKM berkembang.</td></tr>
<tr><td>Lanjut.</td><td>Strategi penuh dan konsultasi intensif.</td><td>Perusahaan multi layanan.</td></tr>
</tbody>
</table>
<h2>Cara Memilih Penyedia SEO Lokal di Jakarta</h2>
<p>Pilih penyedia yang bersedia menjelaskan proses kerja secara terbuka dan menunjukkan studi kasus nyata. Baca panduan <a href="/jasa-seo-jakarta-profesional/">layanan jasa SEO Jakarta profesional</a> untuk memahami ruang lingkup pekerjaan yang sehat.</p>
<p>Selain itu, pastikan agensi memahami cara kerja konten yang siap dikutip mesin pencari generatif. Pelajari <a href="/strategi-content-marketing/">strategi content marketing</a> yang kami terapkan dan kenali <a href="/tentang-kami/">tim di balik Jurnal SEO Nusantara</a> sebelum memutuskan kerja sama.</p>
<p>Untuk memperluas wawasan, bandingkan juga laporan industri dari <a href="https://example.org/laporan-seo-lokal-2025" rel="noopener">lembaga riset pemasaran digital</a> dan panduan resmi di <a href="https://example.com/panduan-pencarian-lokal" rel="noopener nofollow">portal pencarian</a>.</p>
<h2>Langkah Audit Teknis Sebelum Optimasi</h2>
<p>Audit teknis adalah fondasi sebelum konten dioptimasi. Tanpa fondasi yang rapi, upaya menulis artikel dan membangun tautan sering kali tidak memberi hasil maksimal.</p>
<p>Proses audit mencakup pemeriksaan status HTTP, tag canonical, atribut robots, dan struktur heading. Temuan dari tahap ini menjadi prioritas perbaikan sebelum strategi konten dijalankan.</p>
<h3>Pemeriksaan Kecepatan Halaman</h3>
<p>Gunakan alat pengukuran Core Web Vitals untuk melihat kecepatan halaman di perangkat seluler. Kompres gambar, aktifkan cache, dan kurangi skrip pihak ketiga yang memperlambat tampilan halaman.</p>
<p>Selain kecepatan, periksa apakah gambar memiliki ukuran yang sesuai dan atribut alt yang deskriptif. Gambar yang terlalu besar memperlambat pemuatan halaman dan merugikan pengalaman pengunjung dari ponsel.</p>
<h3>Struktur Data dan Tautan Internal</h3>
<p>Tambahkan schema Article, FAQPage, dan BreadcrumbList agar mesin pencari memahami isi halaman. Rangkai tautan internal antarartikel dalam klaster topik yang sama agar otoritas halaman terbangun merata.</p>
<h3>Pemantauan Indeksasi</h3>
<p>Periksa laporan indeks di Google Search Console untuk memastikan halaman penting telah terindeks. Halaman yang tertahan di tahap penemuan biasanya memiliki tautan internal yang terlalu sedikit.</p>
<h2>Kesimpulan</h2>
<p>Layanan SEO yang baik menggabungkan audit teknis, riset kata kunci, konten berkualitas, dan pengukuran hasil secara berkala. Evaluasi penyedia Anda dengan indikator yang jelas agar anggaran pemasaran bekerja efisien. Hasilnya adalah pertumbuhan trafik yang lebih stabil dibandingkan iklan berbayar.</p>
`,
};

const article102 = {
  id: 102,
  slug: 'tips-seo',
  title: 'Tips SEO Dasar untuk Pemula yang Baru Memulai',
  seoTitle: 'Tips SEO Dasar untuk Pemula yang Baru Memulai',
  keyword: 'tips seo',
  metaDescription: 'Tips SEO dasar untuk pemula yang ingin memahami cara kerja optimasi mesin pencari sebelum mendalami strategi lanjutan.',
  excerpt: 'Tips SEO dasar untuk pemula yang baru memulai perjalanan optimasi mesin pencari.',
  categoryId: 2,
  tagIds: [11, 14],
  daysAgo: 27,
  minute: 45,
  featuredMediaId: 502,
  image: '/wp-content/uploads/2025/11/tips-seo.webp',
  images: ['/wp-content/uploads/2025/11/tips-seo.webp'],
  schema: ['article'],
  bodyHtml: `
<p>Tips SEO dasar membantu pemilik situs memahami cara kerja mesin pencari sebelum masuk ke strategi lanjutan. Mulailah dari riset kata kunci sederhana untuk mengetahui istilah yang dicari calon pembaca.</p>
<p>Setelah daftar kata kunci tersusun, tulis judul yang jelas dan deskriptif. Pastikan kata kunci utama muncul di judul, paragraf pertama, dan minimal satu subjudul agar topik halaman mudah dipahami.</p>
<h2>Langkah Praktis untuk Pemula</h2>
<p>Perhatikan kecepatan halaman dan pastikan situs dapat dibuka di ponsel. Tambahkan tautan internal ke artikel terkait dan pasang alat analitik untuk memantau trafik pencarian setiap minggu.</p>
<p>Terakhir, perbarui artikel lama secara berkala ketika ada informasi baru. Konsistensi menerbitkan konten bermanfaat lebih penting daripada mengejar banyak kata kunci sekaligus dalam satu halaman.</p>
<p>Catat setiap perubahan yang Anda lakukan agar hasilnya mudah dievaluasi. Dengan begitu, keputusan berikutnya didasarkan pada data, bukan sekadar perkiraan.</p>
`,
};

const article103 = {
  id: 103,
  slug: 'cara-meningkatkan-peringkat-website',
  title: 'Cara Meningkatkan Peringkat Website di Google',
  seoTitle: 'Cara Meningkatkan Peringkat Website di Google',
  keyword: 'cara meningkatkan peringkat website',
  metaDescription: 'Cara meningkatkan peringkat website di Google lewat perbaikan teknis, konten yang menjawab pertanyaan, dan tautan yang relevan.',
  excerpt: 'Langkah praktis meningkatkan peringkat website di Google untuk pemilik bisnis.',
  categoryId: 2,
  tagIds: [11, 16],
  daysAgo: 28,
  minute: 5,
  featuredMediaId: 503,
  image: '/wp-content/uploads/2025/11/peringkat-website.webp',
  imageAlt: 'Ilustrasi peningkatan peringkat website di hasil pencarian Google',
  images: ['/wp-content/uploads/2025/11/peringkat-website.webp'],
  faq: [
    {
      q: 'Apakah peringkat bisa naik tanpa membangun tautan?',
      a: 'Bisa, terutama jika konten menjawab pertanyaan spesifik dan struktur teknis situs sudah rapi. Tautan mempercepat proses, tetapi bukan satu-satunya faktor.',
    },
    {
      q: 'Seberapa sering konten perlu diperbarui?',
      a: 'Perbarui artikel ketika ada data baru atau perubahan kebijakan mesin pencari. Untuk topik stabil, peninjauan setiap enam bulan biasanya cukup.',
    },
    {
      q: 'Mengapa halaman baru lama tidak kunjung terindeks?',
      a: 'Periksa sitemap, tautan internal, dan laporan indeks di Google Search Console. Halaman yang jarang ditautkan sering tertahan di tahap penemuan.',
    },
  ],
  bodyHtml: `
<p>Cara meningkatkan peringkat website di Google adalah proses bertahap yang menggabungkan perbaikan teknis, konten berkualitas, dan tautan yang relevan. Banyak pemilik situs mengira peringkat bisa naik dalam semalam, padahal mesin pencari membutuhkan waktu untuk merayapi dan menilai halaman baru.</p>
<p>Sebagai AI, saya tidak memiliki pengalaman pribadi tentang situs Anda, tetapi berikut panduan umum yang bisa diterapkan.</p>
<figure><img src="/wp-content/uploads/2025/11/peringkat-website.webp" alt="Ilustrasi peningkatan peringkat website di hasil pencarian Google" width="1200" height="675" loading="lazy"><figcaption>Perbaikan teknis menjadi langkah awal sebelum optimasi konten.</figcaption></figure>
<h2>Langkah Pertama: Perbaiki Kecepatan Website</h2>
<p>Kecepatan halaman memengaruhi pengalaman pengunjung dan peringkat di hasil pencarian. Kompres gambar, hapus plugin yang tidak terpakai, dan aktifkan cache di server Anda.</p>
<p>**Catatan penting:** hindari membeli tautan spam karena dapat memicu penalti dari mesin pencari. Fokuslah pada perbaikan yang memberi nilai nyata bagi pembaca.</p>
<h2>Langkah Kedua: Publikasikan Konten yang Menjawab Pertanyaan</h2>
<p>Mesin pencari menyukai halaman yang menjawab pertanyaan pengguna secara langsung. Susun konten dengan subjudul jelas, paragraf pendek, dan daftar poin agar mudah dibaca.</p>
<p>Jika Anda membutuhkan bantuan, lihat paket <a href="/layanan-seo-lama/">layanan SEO lama</a> yang pernah kami sediakan. Anda juga bisa membaca <a href="/konsultan-seo-jakarta-panduan-lengkap/">panduan konsultan SEO Jakarta</a> dan mengenal <a href="/tentang-kami/">tentang kami</a>.</p>
<p>Untuk referensi tambahan, kunjungi <a href="https://example.org/panduan-optimasi" rel="noopener">panduan optimasi</a> dan <a href="https://example.com/alat-kecepatan" rel="noopener nofollow">daftar alat kecepatan</a>.</p>
<h2>Kesalahan yang Sering Terjadi</h2>
<ul>
<li>Menumpuk terlalu banyak kata kunci dalam satu paragraf.</li>
<li>Mengabaikan atribut alt pada gambar penting.</li>
<li>Membiarkan halaman duplikat tanpa tag canonical.</li>
<li>Tidak memeriksa laporan indeks secara berkala.</li>
</ul>
<h2>Kesimpulan</h2>
<p>Naiknya peringkat adalah hasil dari perbaikan kecil yang dilakukan konsisten. Mulailah dari audit teknis, rapikan struktur halaman, lalu dukung dengan konten yang benar-benar membantu pembaca.</p>
`,
};

const article104 = {
  id: 104,
  slug: 'jasa-seo-jakarta-profesional',
  title: 'Jasa SEO Jakarta Profesional untuk Bisnis Anda',
  seoTitle: 'Jasa SEO Jakarta Profesional untuk Bisnis Anda',
  keyword: 'jasa seo jakarta',
  metaDescription: 'Jasa SEO Jakarta profesional membantu bisnis Anda naik ke halaman pertama Google. Simak layanan, proses kerja, dan hasil yang bisa diukur.',
  excerpt: 'Jasa SEO Jakarta profesional dengan proses kerja transparan dan hasil yang bisa diukur.',
  categoryId: 2,
  tagIds: [11, 12, 13],
  daysAgo: 29,
  minute: 10,
  featuredMediaId: 504,
  image: '/wp-content/uploads/2025/11/jasa-seo-jakarta-profesional.webp',
  imageAlt: 'Tim jasa SEO Jakarta profesional sedang mengevaluasi laporan peringkat',
  images: ['/wp-content/uploads/2025/11/jasa-seo-jakarta-profesional.webp'],
  faq: [
    {
      q: 'Berapa biaya jasa SEO Jakarta profesional?',
      a: 'Biaya jasa SEO Jakarta profesional disesuaikan dengan ruang lingkup pekerjaan, jumlah halaman target, dan tingkat persaingan kata kunci di industri Anda.',
    },
    {
      q: 'Apakah ada laporan bulanan?',
      a: 'Ya, setiap klien menerima laporan bulanan yang memuat peringkat kata kunci, trafik organik, tautan yang dibangun, dan rekomendasi tindak lanjut.',
    },
    {
      q: 'Berapa lama kontrak kerja sama berjalan?',
      a: 'Kontrak minimum berjalan tiga bulan agar perbaikan teknis dan konten memiliki waktu cukup untuk menunjukkan dampak pada peringkat pencarian.',
    },
  ],
  bodyHtml: `
<p>Jasa SEO Jakarta profesional adalah layanan optimasi menyeluruh yang menggabungkan audit teknis, riset kata kunci, dan pembuatan konten untuk mendorong halaman bisnis Anda ke peringkat teratas Google. Tim kami bekerja dengan pendekatan berbasis data sejak 2019 dan telah menangani lebih dari 120 proyek untuk UMKM hingga perusahaan menengah di Jabodetabek.</p>
<p>Setiap proyek dimulai dari audit menyeluruh terhadap kondisi teknis situs, kualitas konten yang sudah tayang, dan profil tautan yang ada saat ini. Hasil audit menjadi dasar penyusunan rencana kerja yang realistis.</p>
<figure><img src="/wp-content/uploads/2025/11/jasa-seo-jakarta-profesional.webp" alt="Tim jasa SEO Jakarta profesional sedang mengevaluasi laporan peringkat" width="1200" height="675" loading="lazy"><figcaption>Evaluasi laporan peringkat dilakukan setiap dua minggu.</figcaption></figure>
<h2>Layanan Jasa SEO Jakarta Profesional</h2>
<p>Lingkup pekerjaan kami mencakup perbaikan teknis, optimasi on-page, produksi konten, dan pembangunan tautan yang relevan. Semua pekerjaan dijalankan oleh spesialis yang berpengalaman di bidangnya masing-masing.</p>
<p>Setiap paket dimulai dengan sesi kickoff bersama pemilik bisnis untuk menyelaraskan target penjualan dan prioritas halaman. Kami kemudian menyusun peta kata kunci yang membagi kata kunci utama ke halaman layanan dan artikel pendukung.</p>
<ul>
<li>Audit teknis dan perbaikan indeksasi halaman.</li>
<li>Riset kata kunci dan pemetaan topik per halaman layanan.</li>
<li>Optimasi judul, meta description, heading, dan tautan internal.</li>
<li>Penulisan artikel pendukung untuk klaster topik utama.</li>
<li>Pemantauan peringkat dan pelaporan bulanan.</li>
</ul>
<h2>Paket Kerja Sama</h2>
<p>Kami menyediakan tiga pilihan paket yang bisa disesuaikan dengan anggaran pemasaran Anda. Berikut ringkasan cakupan tiap paket.</p>
<table>
<thead><tr><th>Paket.</th><th>Cakupan pekerjaan.</th><th>Fokus utama.</th></tr></thead>
<tbody>
<tr><td>Dasar.</td><td>Audit teknis, optimasi on-page, dan laporan bulanan.</td><td>Bisnis lokal yang baru memulai.</td></tr>
<tr><td>Menengah.</td><td>Audit teknis, optimasi on-page, empat artikel pendukung, dan laporan bulanan.</td><td>UMKM yang ingin memperluas jangkauan.</td></tr>
<tr><td>Lanjut.</td><td>Strategi penuh, delapan artikel pendukung, pembangunan tautan, dan sesi konsultasi.</td><td>Perusahaan dengan banyak lini layanan.</td></tr>
</tbody>
</table>
<p>Paket dapat digabungkan dengan layanan konsultasi konten mingguan untuk bisnis yang belum memiliki tim penulis internal. Semua harga disesuaikan setelah audit awal selesai.</p>
<h2>Proses Kerja yang Transparan</h2>
<p>Kami membagi pekerjaan ke dalam sprint dua mingguan dengan laporan yang mudah dipahami oleh tim pemasaran maupun pemilik bisnis. Setiap sprint memiliki target yang jelas dan dapat dievaluasi bersama.</p>
<p>Di akhir setiap sprint, kami mengirim ringkasan pekerjaan yang selesai, kendala yang ditemui, dan rencana sprint berikutnya. Anda dapat memberikan masukan langsung melalui rapat daring singkat.</p>
<p>Untuk memahami dasar-dasar optimasi, baca panduan <a href="/konsultan-seo-jakarta-panduan-lengkap/">konsultan SEO Jakarta</a> yang kami terbitkan. Panduan tersebut menjelaskan komponen biaya, alur audit, dan indikator keberhasilan yang perlu dipantau.</p>
<h2>Hasil yang Bisa Diukur</h2>
<p>Klien kami memantau peningkatan trafik organik, jumlah prospek dari formulir kontak, dan peringkat kata kunci target setiap bulan. Kami juga rutin mempublikasikan wawasan tentang <a href="/strategi-content-marketing/">strategi content marketing</a> dan <a href="/tentang-kami/">profil tim kami</a> agar calon klien mengenal cara kerja kami.</p>
<p>Laporan bulanan memuat perbandingan dengan bulan sebelumnya sehingga Anda dapat melihat arah pertumbuhan secara jelas. Kami juga menjelaskan penyebab setiap kenaikan atau penurunan peringkat. Angka-angka tersebut dilaporkan apa adanya tanpa pembulatan yang menyesatkan.</p>
<p>Sebagai pembanding, lihat standar pengukuran di <a href="https://example.org/standar-laporan-seo" rel="noopener">laporan industri</a> dan pedoman resmi di <a href="https://example.com/pedoman-penilaian-kualitas" rel="noopener nofollow">portal pedoman</a>.</p>
<h2>Studi Kasus Singkat</h2>
<p>Salah satu klien kami, sebuah klinik gigi di Jakarta Selatan, mengalami kenaikan trafik organik sebesar 180% dalam enam bulan setelah perbaikan teknis dan pembaruan sepuluh artikel lama. Proses yang sama kami terapkan untuk setiap klien baru.</p>
<p>Klien lain di bidang layanan hukum berhasil menempati posisi lima besar untuk tiga kata kunci utama dalam sepuluh minggu. Kuncinya adalah pemetaan kata kunci yang tepat dan perbaikan tautan internal.</p>
<p>Kami tidak menampilkan nama klien tanpa izin tertulis, namun ringkasan metodologi dapat dibagikan saat sesi konsultasi awal.</p>
<h2>Mengapa Memilih Kami</h2>
<p>Kami tidak menjanjikan peringkat nomor satu dalam seminggu. Sebagai gantinya, kami menawarkan proses kerja yang terukur, komunikasi rutin, dan kepemilikan penuh atas aset digital Anda.</p>
<p>Setiap anggota tim memiliki pengalaman minimal empat tahun di bidang SEO teknis dan pemasaran konten. Kami juga membatasi jumlah klien per konsultan agar kualitas pekerjaan tetap terjaga. Komunikasi berlangsung melalui satu manajer akun yang memahami seluruh riwayat proyek Anda.</p>
<p>Seluruh konten dan data tetap menjadi milik klien. Saat kerja sama berakhir, kami menyerahkan dokumentasi lengkap beserta rekomendasi langkah berikutnya.</p>
`,
};

module.exports = { 101: article101, 102: article102, 103: article103, 104: article104 };
