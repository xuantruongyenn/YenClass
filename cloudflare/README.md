# Lớp cô Yến chạy độc lập

Bản này chạy trên Cloudflare Pages Functions và D1 của chủ app. Không dùng Sites, tài khoản ChatGPT hay API OpenAI để vận hành. Subdomain ngoài Cloudflare dùng CNAME nên không cần đổi nameserver của `truongdx.id.vn`.

## Triển khai

- Cấu hình không bí mật: `cloudflare/deployment.json`.
- Build: `npm run build:cloudflare` → `dist-cloudflare/worker.mjs`.
- Kiểm tra: `npm test`.
- Triển khai lại: đặt `CLOUDFLARE_API_TOKEN` có quyền Pages Write đúng tài khoản rồi chạy `node scripts/deploy-cloudflare.mjs`. Script kiểm tra binding D1 trước khi tải bản mới. Có thể dùng bước này trong CI; không đưa token vào repository.
- Pages advanced mode dùng `_worker.js`, manifest rỗng và `fail_open: false`. Mọi tài nguyên app được xử lý qua lớp đăng nhập, không có bản HTML dự phòng để lộ dữ liệu nếu Functions không chạy.
- Production gắn binding `DB` vào database `lopcoyen`. Preview không được gắn database thật.
- Schema độc lập nằm ở `cloudflare/schema.sql`; không sửa migration đã áp dụng của bản Sites.

## Đăng nhập

Giáo viên tự đăng ký tại `/register` bằng tên thầy/cô, tên đăng nhập và mật khẩu. Không yêu cầu hoặc xác nhận email cho tài khoản mới. Tài khoản ban đầu bắt buộc đổi mật khẩu trước khi đọc/ghi sổ lớp. File chứa mật khẩu ban đầu chỉ lưu cục bộ trong `outputs/`, không đưa lên GitHub.

Trình duyệt dùng Web Crypto PBKDF2-SHA256 với salt riêng và 600.000 vòng để tạo bằng chứng mật khẩu. Máy chủ lưu SHA-256 có salt riêng của bằng chứng đó, không lưu mật khẩu hoặc bằng chứng đăng nhập. Kiểm tra verifier dùng Web Crypto HMAC verification để tránh so sánh chuỗi bí mật. Đây là thông tin xác thực tương đương mật khẩu khi truyền, nên toàn bộ luồng yêu cầu HTTPS; không ghi proof, cookie hay mật khẩu vào log.

Phiên đăng nhập là token ngẫu nhiên 256 bit, chỉ lưu SHA-256 của token trong D1. Cookie `__Host-lopcoyen` có Secure, HttpOnly, SameSite=Strict, Path=/ và hết hạn sau 7 ngày. Đăng xuất thu hồi phiên hiện tại; đổi mật khẩu thu hồi mọi phiên cũ. Thao tác thay đổi yêu cầu Origin cùng website. Giới hạn thử sai theo IP và giới hạn tổng được lưu trong D1, không phụ thuộc bộ nhớ Worker. Bản ghi giới hạn hết hạn được dọn khi đăng nhập.

Bản độc lập không tin các header danh tính Sites/ChatGPT hoặc header email từ người gọi. Chỉ sau khi kiểm tra cookie trong D1 mới chuyển yêu cầu cho phần quản lý lớp dùng chung.

Đổi mật khẩu hoặc đăng xuất: bấm **Tài khoản** trên đầu app. Quên mật khẩu cần chủ tài khoản Cloudflare đặt lại thông qua quy trình quản trị; chưa có dịch vụ gửi email khôi phục.

## Dữ liệu cũ

Database mới tách khỏi database do Sites quản lý. Không tự thay thế dữ liệu cũ và không nhập nội dung bị cắt từ công cụ xem database. Tải **Dữ liệu & hướng dẫn → Tải bản sao lưu** ở app cũ, rồi đăng nhập app mới và chọn **Nhập bản sao lưu**. Trước khi hoàn tất, đối chiếu số lớp, học sinh, buổi học, phiếu, tiền đã thu và công nợ. Giữ bản cũ làm đối chiếu cho đến khi xác nhận xong.

Sổ mới trống hiển thị nhắc nhập bản sao; dữ liệu nhập được lưu thật vào D1, không nằm trong chế độ minh họa.

## DNS

Sau khi thêm hostname vào Pages Custom domains, thêm CNAME ở ZoneDNS:

| Loại | Tên | Đích |
| --- | --- | --- |
| CNAME | lopcoyen | lopcoyen-truongdx.pages.dev |

Chờ Pages xác nhận hostname và chứng chỉ HTTPS. Không chỉ tạo CNAME mà bỏ qua bước khai báo hostname trong Pages. Không thay các bản ghi Google Sites của `www.truongdx.id.vn`.


## Thêm demo vào bản đang chạy

Trước khi triển khai mã có demo, kiểm tra `PRAGMA table_info(auth_users)`. Nếu chưa có `role`, áp dụng `migrations/002-demo-role.sql` đúng một lần. Không chạy lại bước khởi tạo hoặc thay thông tin tài khoản owner. Thêm user `demo`, role `demo`, `must_change_password=0` bằng cùng quy trình tạo salt và verifier trong `auth.js`. Mật khẩu demo công khai ghi trong README chính và trang đăng nhập; mật khẩu owner luôn riêng tư.

Sandbox dùng khóa `demo:<hash của token phiên>` trong `app_state`; khóa sổ thật gốc vẫn là `classroom`, các sổ thật mới dùng `teacher:<account id>`. Server chọn khóa từ phiên đã xác thực, không nhận khóa từ client. Reset giữ revision tăng dần để chặn các lần ghi cũ. Chạy `npm test` và build trước khi deploy; kiểm tra hai phiên demo độc lập và revision sổ thật không đổi.


## Nhiều tài khoản giáo viên

Áp dụng `migrations/003-teacher-accounts.sql` trước khi triển khai bản có đăng ký. Đây là migration cộng thêm bảng, chạy lại được; không cập nhật/xóa tài khoản, phiên hoặc sổ cũ. Bản cài mới dùng toàn bộ `schema.sql`.

- `auth_users` và `auth_sessions` giữ nguyên tài khoản gốc và demo. Chỉ ID `owner` từ bảng cũ dùng sổ `classroom`.
- `teacher_accounts` và `teacher_sessions` lưu tài khoản tự đăng ký. Tách bảng xác thực để cả các URL của bản triển khai cũ cũng không nhận được tài khoản hoặc cookie của giáo viên mới. Không đưa tài khoản mới vào bảng legacy.
- Mỗi tài khoản mới được server cấp UUID, sổ `teacher:<UUID>` và phiên 7 ngày trong một D1 batch transaction. Lỗi bất kỳ bước nào rollback cả ba bản ghi. Tên đăng nhập duy nhất không phân biệt hoa thường và được kiểm tra với tài khoản cũ; không nhận ID, quyền hoặc khóa sổ từ client.
- GET sổ trả `workspaceKey`; PUT sổ và reset demo cần header `X-Workspace-Key` khớp với sổ đang được xác thực. Đây là kiểm tra tab cũ sau khi đổi cookie, không thay thế xác thực phiên. Giữ kiểm tra revision để chặn ghi đè trong cùng sổ. Tab đang chạy JS cũ cần tải lại trước khi lưu.
- Đổi mật khẩu chỉ thu hồi các phiên của chính tài khoản đó; đăng xuất/hết hạn phiên thật không xóa sổ. Import chỉ thay dữ liệu trong sổ của tài khoản đang đăng nhập. Demo không được đổi mật khẩu hoặc tự chuyển thành tài khoản thật.
- Đăng ký giới hạn 5 lượt/IP/giờ và 100 lượt tổng/giờ, tách bộ đếm khỏi đăng nhập. Mật khẩu được dẫn xuất trong trình duyệt như luồng đăng nhập; server lưu verifier có salt riêng. Chưa có khôi phục mật khẩu qua email; chủ Cloudflare có thể hỗ trợ đặt lại bằng quy trình quản trị.

Trước rollout, sao lưu sổ `classroom` ngay trong D1 bằng một khóa backup riêng. Sau rollout kiểm tra dữ liệu và revision gốc không đổi, hai tài khoản mới không đọc/ghi lẫn nhau, tab cũ bị chặn và URL bản cũ không nhận cookie mới. Không di chuyển, tái tạo hoặc nhập đè sổ gốc khi bật đăng ký.
