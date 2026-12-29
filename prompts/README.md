# Prompt & Rubrik (Versioned)

Folder ini menyimpan prompt Layer 2 yang **tidak di-hardcode** di dalam fungsi. Prompt dibaca saat runtime oleh `src/audit/layer2.js` berdasarkan `llm.promptFile` di `config/audit.config.json`.

## Daftar

| File | Versi | Kegunaan |
| --- | --- | --- |
| `layer2-review.md` | `1.0.0` | Prompt penilaian konten, SEO, GEO, E-E-A-T, freshness |
| `layer2-review.schema.json` | `1.0.0` | JSON Schema output Layer 2 (divalidasi Zod di `src/audit/schema.js`) |

## Aturan perubahan

- Setiap perubahan isi prompt atau schema **wajib menaikkan `version`** di front matter `layer2-review.md` dan (bila berubah) `title`/versi schema.
- Versi prompt dicatat di setiap baris `llm_usage.prompt_version` dan `audited_articles.layer2_json.promptVersion`, sehingga `GENERATOR_FEEDBACK.md` bisa mengelompokkan temuan per versi.
- Placeholder yang dikenali: `{{current_date}}`, `{{site_name}}`, `{{site_url}}`, `{{language}}`, `{{keyword}}`, `{{intent}}`, `{{cluster_label}}`, `{{published_at}}`, `{{layer1_summary}}`, `{{article_json}}`, `{{output_schema}}`.
- Jangan menaruh secret/kredensial di prompt.
- Output LLM wajib lolos validasi schema; bila gagal, sistem menandai `layer2_status = "failed"` dan tetap menyelesaikan artikel lain (graceful degradation).
