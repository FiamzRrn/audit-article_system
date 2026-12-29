'use strict';

// Artikel fixture site-b ("Bisnis Digital ID").
//   #201 digital marketing agency -> HEALTHY
//   #202 jasa desain logo         -> PRUNE (thin content)
//   #203 harga digital marketing  -> OPTIMIZE (mismatch slug generator vs WordPress)

const article201 = {
  id: 201,
  slug: 'digital-marketing-agency',
  title: 'Digital Marketing Agency untuk UMKM yang Sedang Bertumbuh',
  seoTitle: 'Digital Marketing Agency untuk UMKM yang Bertumbuh',
  keyword: 'digital marketing agency',
  metaDescription: 'Digital marketing agency membantu UMKM merancang kampanye terukur di kanal digital. Simak layanan, alur kerja, dan indikator keberhasilan yang dipantau.',
  excerpt: 'Panduan memilih digital marketing agency untuk UMKM yang ingin bertumbuh terukur.',
  categoryId: 2,
  tagIds: [21, 22, 25],
  daysAgo: 29,
  minute: 5,
  featuredMediaId: 601,
  image: '/wp-content/uploads/2025/11/digital-marketing-agency.webp',
  imageAlt: 'Tim digital marketing agency menyusun rencana kampanye untuk UMKM',
  images: ['/wp-content/uploads/2025/11/digital-marketing-agency.webp'],
  faq: [
    {
      q: 'Berapa anggaran minimum untuk bekerja sama dengan digital marketing agency?',
      a: 'Anggaran minimum bergantung pada saluran yang dipilih, namun umumnya UMKM memulai dengan anggaran media dan pengelolaan yang disesuaikan dengan target penjualan bulanan.',
    },
    {
      q: 'Apakah kontrak kerja sama bisa dihentikan kapan saja?',
      a: 'Kontrak berjalan tiga bulan untuk siklus pertama, setelah itu perpanjangan disepakati bersama berdasarkan hasil evaluasi kampanye dan kesepakatan kedua pihak.',
    },
    {
      q: 'Laporan apa saja yang diterima setiap bulan?',
      a: 'Anda menerima laporan biaya per prospek, rasio konversi, nilai pesanan rata-rata, serta rekomendasi tindakan untuk bulan berikutnya.',
    },
  ],
  bodyHtml: `
<p>Digital marketing agency adalah mitra strategis yang membantu UMKM merancang kampanye terukur di kanal digital. Dengan pendampingan yang tepat, anggaran pemasaran yang terbatas dapat diarahkan ke saluran yang benar-benar mendatangkan pembeli.</p>
<p>Menurut laporan industri pada 2025, sekitar 64% UMKM di Indonesia meningkatkan belanja iklan digital setelah melihat hasil penjualan yang terukur dari kampanye sebelumnya. Angka ini menunjukkan bahwa disiplin pengukuran menjadi kunci kerja sama yang sehat.</p>
<p>Banyak pemilik usaha ragu memakai jasa agensi karena khawatir anggaran habis tanpa hasil. Keraguan itu wajar, sehingga kami membuka akses ke dasbor kampanye dan laporan biaya sejak pekan pertama.</p>
<figure><img src="/wp-content/uploads/2025/11/digital-marketing-agency.webp" alt="Tim digital marketing agency menyusun rencana kampanye untuk UMKM" width="1200" height="675" loading="lazy"><figcaption>Rencana kampanye disusun bersama pemilik usaha setiap awal kuartal.</figcaption></figure>
<h2>Layanan Digital Marketing Agency untuk UMKM</h2>
<p>Kami membantu pemilik usaha memilih saluran yang paling sesuai dengan produk dan calon pembelinya. Fokus kami adalah kampanye yang dapat diukur, bukan sekadar ramai di media sosial.</p>
<ul>
<li>Riset audiens dan penyusunan pesan utama merek.</li>
<li>Pengelolaan iklan pencarian dan media sosial berbayar.</li>
<li>Optimasi halaman produk dan halaman pendaftaran.</li>
<li>Pengelolaan konten media sosial dan surel mingguan.</li>
<li>Pelaporan kinerja dengan metrik penjualan.</li>
</ul>
<p>Setiap saluran diuji dalam skala kecil sebelum anggaran diperbesar. Pendekatan ini membantu UMKM mengetahui saluran mana yang paling efisien lebih cepat.</p>
<h2>Alur Kerja Sama yang Jelas</h2>
<p>Setiap kerja sama dimulai dengan sesi diskusi tujuan bisnis dan pemeriksaan data penjualan yang tersedia. Kami lalu menyusun rencana kampanye selama tiga bulan pertama.</p>
<p>Di akhir setiap bulan, kami mengadakan rapat evaluasi untuk membahas hasil, kendala, dan rencana bulan berikutnya. Anda menerima laporan tertulis yang mudah dipahami tim internal.</p>
<p>Kami juga menyediakan templat laporan mingguan yang dapat diakses kapan saja. Dengan begitu, pemilik usaha tidak perlu menunggu akhir bulan untuk mengetahui perkembangan kampanye.</p>
<p>Untuk memahami pilihan desain identitas, baca panduan <a href="/jasa-desain-logo/">jasa desain logo profesional</a> yang kami terbitkan. Anda juga dapat mengenal <a href="/tentang-kami/">tim redaksi kami</a> sebelum memulai kerja sama.</p>
<h2>Indikator Keberhasilan yang Perlu Dipantau</h2>
<p>Keberhasilan kampanye diukur dari biaya per prospek, rasio konversi, dan nilai pesanan rata-rata. Ketiga indikator tersebut lebih dekat dengan kesehatan bisnis dibandingkan jumlah pengikut media sosial.</p>
<p>Kami menyarankan penetapan target awal yang realistis, misalnya penurunan biaya per prospek sebesar 15% dalam tiga bulan. Target tersebut ditinjau ulang bersama setiap awal kuartal.</p>
<p>Untuk referensi, lihat standar pengukuran di <a href="https://example.org/standar-kampanye-digital" rel="noopener">laporan industri</a> dan panduan di <a href="https://example.com/panduan-iklan-umkm" rel="noopener nofollow">portal panduan iklan</a>.</p>
<h2>Kesalahan yang Sering Dilakukan UMKM</h2>
<p>Banyak pemilik usaha mengganti strategi terlalu cepat sebelum data terkumpul cukup. Berikan waktu minimal satu siklus kampanye penuh sebelum menilai apakah sebuah saluran layak dilanjutkan.</p>
<p>Kesalahan lain adalah tidak memasang pelacakan konversi di halaman pendaftaran. Tanpa pelacakan, tim tidak dapat mengetahui saluran mana yang benar-benar menghasilkan penjualan.</p>
<p>Selain itu, hindari menyalin mentah-mentah kampanye pesaing tanpa memahami audiens sendiri. Setiap pasar memiliki karakteristik yang berbeda, termasuk harga dan cara pembayaran.</p>
<h2>Mengapa Bekerja Sama dengan Kami</h2>
<p>Kami membatasi jumlah klien agar setiap akun mendapat perhatian memadai. Setiap laporan disertai rekomendasi tindakan yang bisa langsung dijalankan tim Anda.</p>
<p>Tim kami terdiri dari strategist, pengiklan, dan analis data yang bekerja dalam satu alur komunikasi. Anda cukup berkomunikasi dengan satu manajer akun untuk seluruh kebutuhan kampanye.</p>
<p>Seluruh akun iklan dan data pelanggan tetap menjadi milik usaha Anda. Saat kerja sama berakhir, kami membantu proses serah terima akses dan dokumentasi.</p>
<p>Dengan proses yang transparan, digital marketing agency dapat menjadi perpanjangan tim pemasaran internal Anda.</p>
<p>Sebelum menandatangani kontrak, tanyakan bagaimana agensi mengukur keberhasilan dan seberapa sering laporan dikirim. Jawaban yang jelas menunjukkan bahwa agensi terbiasa bekerja dengan data, bukan sekadar asumsi.</p>
<p>Mulailah dari satu tujuan bisnis yang spesifik, misalnya menambah jumlah prospek dari halaman layanan utama. Setelah tujuan tercapai, perluas kerja sama ke saluran lain secara bertahap sesuai kemampuan tim Anda.</p>
<p>Kami percaya kerja sama jangka panjang tumbuh dari hasil yang bisa dibuktikan, bukan janji manis di awal kontrak. Setiap rekomendasi selalu disertai alasan dan perkiraan dampaknya terhadap penjualan.</p>
`,
};

const article202 = {
  id: 202,
  slug: 'jasa-desain-logo',
  title: 'Jasa Desain Logo Profesional untuk UMKM',
  seoTitle: 'Jasa Desain Logo Profesional untuk UMKM',
  keyword: 'jasa desain logo',
  metaDescription: 'Jasa desain logo profesional untuk UMKM yang ingin memiliki identitas visual kuat dan mudah dikenali calon pelanggan.',
  excerpt: 'Jasa desain logo profesional untuk UMKM dengan proses sederhana dan hasil rapi.',
  categoryId: 3,
  tagIds: [23, 24],
  daysAgo: 28,
  minute: 40,
  featuredMediaId: 602,
  image: '/wp-content/uploads/2025/11/jasa-desain-logo.webp',
  imageAlt: 'Contoh hasil jasa desain logo untuk UMKM',
  images: ['/wp-content/uploads/2025/11/jasa-desain-logo.webp'],
  schema: ['article'],
  bodyHtml: `
<p>Jasa desain logo profesional membantu UMKM memiliki identitas visual yang mudah dikenali calon pelanggan. Logo yang rapi membuat kemasan, kartu nama, dan halaman media sosial terlihat lebih meyakinkan.</p>
<p>Proses desain dimulai dari diskusi singkat tentang nilai merek dan target pasar Anda. Desainer kemudian menyiapkan beberapa konsep awal yang bisa dipilih dan disempurnakan.</p>
<p>Jika Anda juga membutuhkan dukungan promosi, baca layanan <a href="/digital-marketing-agency/">digital marketing agency</a> yang kami sediakan.</p>
<h2>Yang Anda Terima</h2>
<p>Setiap paket mencakup berkas logo dalam format vektor dan gambar siap pakai. Anda juga menerima panduan warna dan tipografi sederhana agar tampilan merek tetap konsisten.</p>
`,
};

const article203 = {
  id: 203,
  slug: 'harga-digital-marketing-umkm',
  title: 'Harga Digital Marketing untuk UMKM: Rincian dan Tips Hemat',
  seoTitle: 'Harga Digital Marketing UMKM: Rincian dan Tips Hemat',
  keyword: 'harga digital marketing',
  metaDescription: 'Harga digital marketing untuk UMKM berbeda tergantung saluran dan ruang lingkup. Simak rincian biaya, tips hemat, dan cara menilai hasil kampanye.',
  excerpt: 'Rincian harga digital marketing untuk UMKM beserta tips memperoleh penawaran yang wajar.',
  categoryId: 2,
  tagIds: [21, 22],
  daysAgo: 27,
  minute: 25,
  featuredMediaId: 603,
  image: '/wp-content/uploads/2025/11/harga-digital-marketing.webp',
  imageAlt: 'Ilustrasi rincian harga digital marketing untuk UMKM',
  images: ['/wp-content/uploads/2025/11/harga-digital-marketing.webp'],
  generator: { id: 7203, slug: 'harga-jasa-digital-marketing' },
  faq: [
    {
      q: 'Apakah harga digital marketing sudah termasuk anggaran iklan?',
      a: 'Umumnya belum, karena biaya pengelolaan dan anggaran media iklan dipisahkan agar pemilik usaha dapat memantau keduanya secara terpisah setiap bulan.',
    },
    {
      q: 'Apakah ada penawaran untuk proyek sekali jalan?',
      a: 'Ada, misalnya untuk penyusunan rencana kampanye atau audit halaman pendaftaran. Proyek sekali jalan cocok untuk usaha yang sudah memiliki tim internal.',
    },
    {
      q: 'Bagaimana cara menegosiasikan harga dengan agensi?',
      a: 'Mulailah dengan ruang lingkup yang jelas dan minta rincian jam kerja. Anda juga dapat meminta uji coba satu saluran sebelum memperluas kerja sama.',
    },
  ],
  bodyHtml: `
<p>Harga digital marketing untuk UMKM umumnya berkisar dari beberapa juta rupiah per bulan hingga puluhan juta rupiah, tergantung saluran dan ruang lingkup pekerjaan. Memahami komponen biaya membantu pemilik usaha menilai penawaran agensi secara lebih objektif.</p>
<p>Survei pelaku usaha pada 2025 menunjukkan sekitar 57% UMKM mengalokasikan 5% hingga 15% pendapatan bulanan untuk pemasaran digital. Alokasi tersebut mencakup iklan berbayar, produksi konten, dan pengelolaan akun.</p>
<p>Kisaran harga di pasar sangat beragam karena setiap agensi memakai cara berbeda dalam menghitung jam kerja dan biaya media. Karena itu, bandingkan penawaran berdasarkan rincian pekerjaan, bukan hanya pada angka total.</p>
<p>Selain biaya langsung, perhitungkan waktu yang perlu disediakan tim internal untuk memberikan masukan dan menyetujui kreatif. Kolaborasi yang lambat sering membuat kampanye terlambat tayang dan anggaran terbuang.</p>
<figure><img src="/wp-content/uploads/2025/11/harga-digital-marketing.webp" alt="Ilustrasi rincian harga digital marketing untuk UMKM" width="1200" height="675" loading="lazy"><figcaption>Rincian anggaran media harus dipisahkan dari biaya pengelolaan.</figcaption></figure>
<h2>Komponen Harga Digital Marketing</h2>
<p>Penawaran agensi biasanya disusun dari beberapa komponen yang saling terkait. Minta rincian setiap komponen agar Anda dapat membandingkan penawaran dari beberapa penyedia.</p>
<ul>
<li>Biaya pengelolaan akun dan penyusunan strategi bulanan.</li>
<li>Anggaran media iklan yang dibayarkan langsung ke platform.</li>
<li>Produksi konten, termasuk foto, video pendek, dan salinan iklan.</li>
<li>Pengembangan halaman pendaftaran atau halaman produk.</li>
<li>Pelaporan, analitik, dan sesi konsultasi bulanan.</li>
</ul>
<h2>Kisaran Biaya Berdasarkan Saluran</h2>
<p>Iklan pencarian umumnya membutuhkan anggaran media tersendiri yang terpisah dari biaya pengelolaan. Media sosial berbayar cocok untuk memperkenalkan produk baru kepada audiens yang lebih luas.</p>
<table>
<thead><tr><th>Saluran.</th><th>Komponen biaya utama.</th><th>Cocok untuk.</th></tr></thead>
<tbody>
<tr><td>Iklan pencarian.</td><td>Biaya per klik dan pengelolaan mingguan.</td><td>Produk yang dicari aktif.</td></tr>
<tr><td>Media sosial berbayar.</td><td>Anggaran tayangan dan produksi kreatif.</td><td>Produk baru dan merek lokal.</td></tr>
<tr><td>Surel dan konten.</td><td>Penulisan, desain, dan alat pengiriman.</td><td>Pelanggan yang membeli ulang.</td></tr>
</tbody>
</table>
<h2>Tips Mendapatkan Harga yang Wajar</h2>
<p>Mulailah dengan ruang lingkup kecil yang fokus pada satu saluran dan satu tujuan bisnis. Setelah hasilnya terukur, perluas anggaran secara bertahap ke saluran berikutnya.</p>
<p>Minta agensi menjelaskan pembagian antara biaya pengelolaan dan anggaran media. Penawaran yang sehat selalu memisahkan kedua pos tersebut agar mudah dievaluasi.</p>
<p>Anda juga dapat meminta simulasi anggaran untuk dua skenario, misalnya anggaran hemat dan anggaran menengah. Dari simulasi tersebut, bandingkan perkiraan jumlah klik, prospek, dan biaya per prospek yang realistis.</p>
<p>Hindari membayar biaya setup yang terlalu besar tanpa penjelasan rinci. Tanyakan deliverables apa saja yang Anda terima pada bulan pertama sebelum memutuskan kerja sama.</p>
<h2>Cara Menilai Apakah Biayanya Layak</h2>
<p>Hitung biaya akuisisi pelanggan dengan membagi total biaya pemasaran dengan jumlah pelanggan baru. Bandingkan angka tersebut dengan nilai pesanan rata-rata untuk mengetahui apakah kampanye menghasilkan laba.</p>
<p>Jika biaya akuisisi lebih besar dari margin per pesanan, tinjau ulang pesan iklan dan halaman pendaftaran sebelum menambah anggaran. Perbaikan kecil pada halaman pendaftaran sering kali lebih murah daripada menaikkan anggaran media.</p>
<p>Hitung juga nilai pelanggan selama beberapa kali pembelian, bukan hanya pesanan pertama. Produk yang dibeli berulang sering kali tetap menguntungkan meskipun biaya akuisisi awalnya terlihat tinggi.</p>
<p>Untuk referensi tambahan, baca <a href="/digital-marketing-agency/">panduan digital marketing agency</a> dan pelajari <a href="/tentang-kami/">profil tim kami</a>. Anda juga dapat membaca <a href="https://example.org/riset-biaya-iklan-umkm" rel="noopener">riset biaya iklan UMKM</a> serta panduan di <a href="https://example.com/panduan-anggaran-pemasaran" rel="noopener nofollow">portal anggaran pemasaran</a>.</p>
<h2>Kapan Harga Bisa Diturunkan?</h2>
<p>Harga dapat diturunkan ketika ruang lingkup pekerjaan menyusut atau ketika proses internal agensi menjadi lebih efisien. Diskusikan penyesuaian ini pada rapat evaluasi kuartalan agar kedua pihak memiliki ekspektasi yang sama.</p>
<p>Hindari memilih penawaran termurah tanpa memeriksa rekam jejak dan kejelasan laporan. Kerja sama yang sehat selalu dilandasi transparansi biaya, target yang realistis, dan komunikasi rutin.</p>
<p>Pada akhirnya, harga yang wajar adalah harga yang disertai kejelasan lingkup, jadwal, dan cara pengukuran. Dengan begitu, pemilik usaha dapat menilai hasil kampanye secara tenang setiap bulan.</p>
<p>Simpan semua penawaran dan laporan dalam satu folder agar perbandingan antarpenyedia mudah dilakukan saat evaluasi tahunan. Dengan pencatatan yang rapi, Anda dapat mengetahui saluran mana yang paling menguntungkan usaha setiap bulan.</p>
`,
};

module.exports = { 201: article201, 202: article202, 203: article203 };
