# vi Glossary

## Sources

- Fork decision (2026-08-23): keep common developer terms in English; translate UI chrome fully.

## Do Not Translate (Locale Additions)

- `OpenCode`, `OpenCode Zen`, `OpenCode Go`, `CoDev`, `CoDev Hub` (product names; preserve casing)
- `CLI`, `TUI`, `MCP`, `OAuth`, `LSP`, `API`
- Common developer terms stay in English: `session`, `prompt`, `token`, `commit`, `branch`, `worktree`, `agent`, `model`, `sandbox`, `cache`, `provider`, `terminal`, `repo`/`repository`, `pull request`, `merge`, `rebase`, `diff`, `checkpoint`, `webview`
- Commands, flags, file paths, keybinds, and code literals (keep exactly as written)

## Preferred Terms

- Settings → "Cài đặt"
- Appearance → "Giao diện"
- Theme → "Chủ đề" (distinct from Appearance; both appear as sibling settings rows)
- Color scheme → "chế độ màu"
- Context (LLM context window) → keep "context" in English
- Steer (mid-run follow-up) → "Điều hướng ngay"
- Language → "Ngôn ngữ"
- Update → "Cập nhật"
- Install → "Cài đặt"
- Download → "Tải xuống"
- Upload → "Tải lên"
- Delete → "Xóa"
- Cancel → "Hủy"
- Retry → "Thử lại"
- Undo/Redo → "Hoàn tác"/"Làm lại"
- Copy/Paste → "Sao chép"/"Dán"
- Share → "Chia sẻ"
- Search → "Tìm kiếm"
- Permission(s) → "quyền"
- Tool → "công cụ" in flowing prose descriptions; keep "tool" in compact technical labels (e.g. "Lệnh gọi tool")
- Error → "lỗi"
- Workspace → "workspace" (keep English; recurring identifier in the product)
- File → "tệp"; Folder/Directory → "thư mục"
- Sign in / Log in → "Đăng nhập"; Sign out → "Đăng xuất"

## Guidance

- Address the user as "bạn"; keep tone clear, direct, and friendly in UI labels.
- Use Vietnamese sentence casing: capitalize only the first word of a label or sentence (and proper nouns) — no English-style Title Case.
- Prefer natural Vietnamese phrasing over literal translation; keep labels short.
- Keep `{{placeholder}}` tokens exactly as in the English source.
- Docs links may point at the Vietnamese docs locale (`/vi`), which is published.

## Avoid

- Avoid translating product and protocol names that are fixed identifiers.
- Avoid mixing multiple Vietnamese terms for the same recurring UI action once a preferred term is established (e.g. always "Hủy" for Cancel, never "Bỏ qua").
- Avoid stiff, overly formal register ("quý khách", "vui lòng" everywhere) — one "vui lòng" per message at most, only where English says "please".
