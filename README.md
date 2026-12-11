# Hofuda (Học phụ đạo)

Ứng dụng web tiếng Việt quản lý lớp học thêm, lịch học, điểm danh, học bù, bài tập và học phí theo số buổi thực học.

- App độc lập: https://hofuda.truongdx.id.vn
- Đường dẫn Cloudflare dự phòng: https://lopcoyen-truongdx.pages.dev
- App Sites cũ để xuất/đối chiếu dữ liệu: https://lop-nho-hoc-phi-18b.xuantruongyen.chatgpt.site
- Kho mã nguồn riêng tư: https://github.com/xuantruongyenn/YenClass

GitHub lưu mã nguồn. Bản độc lập chạy trên Cloudflare Pages Functions và D1 trong tài khoản Cloudflare của chủ app, đăng nhập bằng tài khoản/mật khẩu riêng; không cần ChatGPT. Dữ liệu không nằm trong repository. D1 lưu các bảng riêng theo sổ và từng loại dữ liệu; bản cũ trong `app_state` được giữ nguyên để đối chiếu sau khi chuyển. Cấu hình và hướng dẫn triển khai: [cloudflare/README.md](cloudflare/README.md). Thay đổi code trên GitHub chưa tự triển khai; chạy quy trình deploy đã mô tả.

Database độc lập tách khỏi database Sites cũ. Cần xuất bản sao lưu JSON từ app cũ và nhập sang app mới trước khi dùng sổ lớp thật; không tự nhập dữ liệu bị cắt từ công cụ xem database.

## Dùng thử demo

Mở https://hofuda.truongdx.id.vn/login rồi bấm **Dùng thử demo**. Tài khoản chia sẻ công khai: `demo`, mật khẩu `LopCoYen@2026`. Mỗi lần đăng nhập có sổ mẫu riêng trong 2 giờ, lưu bằng D1, không đọc hoặc ghi sổ thật. Đăng xuất xóa sổ của phiên đó; các phiên hết hạn được dọn khi có lần đăng nhập tiếp theo. Tài khoản demo không được đổi mật khẩu dùng chung.

Mẫu gồm 18 học sinh giả lập, 3 lớp chính, 3 lịch phụ đạo cố định, phụ đạo lẻ/học ghép, học bù, đổi/hủy lịch, điểm danh, bài tập, khoản học liệu, phiếu đã/chưa thông báo và các mức thanh toán. Lịch theo tháng trước, hiện tại và tháng sau tại Việt Nam. Bấm **Khôi phục mẫu** để làm lại sổ của phiên hiện tại. Thông tin liên hệ để trống và tên được đánh dấu “mẫu”.

## Tài khoản giáo viên và sổ riêng

Mở https://hofuda.truongdx.id.vn/register hoặc bấm **Tạo tài khoản giáo viên** tại trang đăng nhập. Nhập tên thầy/cô, email, mật khẩu tối thiểu 8 ký tự và trả lời 3 câu hỏi bí mật (tiếng Việt có dấu, không phân biệt chữ hoa/thường) để tự khôi phục mật khẩu nếu quên. Đăng ký xong mở ngay sổ trống riêng; mỗi tài khoản dùng đầy đủ lớp học, học sinh, lịch, điểm danh, học phí và sao lưu/nhập dữ liệu. Đăng nhập lại cùng email trên thiết bị khác để dùng tiếp sổ đó.

Server chọn sổ từ phiên đăng nhập đã xác thực. Sổ gốc của tài khoản hiện tại giữ nguyên tại `classroom`; tài khoản mới lưu ở `teacher:<ID ngẫu nhiên của tài khoản>`. Demo tiếp tục tách theo từng phiên. Đổi tài khoản ở tab khác sẽ chặn lần lưu từ tab còn giữ sổ cũ và yêu cầu tải lại trang. Không có chức năng chia sẻ sổ giữa các tài khoản hoặc phân cấp quyền trong một sổ.

## Dùng ứng dụng

1. Thêm lớp với ngày học, giờ học và đơn giá mặc định; thêm học sinh với ngày bắt đầu học và đơn giá riêng.
2. Tạo lịch tháng từ lịch cố định, mở từng buổi để điểm danh và ghi nội dung/bài tập. Đổi lịch tác động lên buổi cụ thể.
3. Khi học sinh nghỉ, đặt buổi học bù liên kết với buổi nghỉ. Chỉ điểm danh có mặt mới phát sinh học phí.
4. Lập bảng học phí tháng, sao chép nội dung thông báo gửi phụ huynh rồi đánh dấu đã thông báo; ghi từng lần nhận tiền để theo dõi số còn thiếu.

## Phụ đạo và khoản thu thêm

- **Tạo buổi phụ đạo riêng:** chọn ngày giờ, lớp phụ trách và đúng các cháu tham gia. Có thể chọn học sinh từ nhiều lớp và đặt đơn giá riêng cho từng cháu. Chỉ cháu được điểm danh có mặt mới tính tiền buổi phụ đạo.
- **Ghép vào ca có sẵn:** chọn ca đích và các cháu học thêm, kèm đơn giá từng cháu. Đây là học thêm nên không cần gắn với một buổi nghỉ; dùng chức năng học bù khi cháu cần bù một buổi đã nghỉ.
- **Thêm khoản thu tháng:** đặt tên rõ ràng như “Tài liệu tháng 11” hoặc “Lệ phí kiểm tra”, nhập số tiền và chọn các cháu cần thu. Số tiền được áp dụng riêng cho mỗi cháu đã chọn và hiện thành dòng riêng trong phiếu học phí.
- Sau khi thêm khoản thu hoặc cập nhật học phí đã thông báo, mở lại phiếu, kiểm tra các dòng tiền và gửi thông báo mới. Các khoản đã đóng vẫn được giữ lại để tính số còn thiếu.

Thông báo được soạn để sao chép; ứng dụng không tự gửi Zalo, SMS hoặc email. Bản Cloudflare độc lập bắt đầu với sổ trống, có nhắc nhập bản sao lưu. Bản Sites cũ vẫn có chế độ minh họa khi chưa khởi tạo dữ liệu.

## Lưu trữ và quyền truy cập

Dữ liệu của bản độc lập lưu trên Cloudflare D1 qua máy chủ. Mỗi tài khoản dùng mật khẩu riêng; phiên đăng nhập dùng cookie Secure/HttpOnly. Tài khoản được cấp ban đầu vẫn phải đổi mật khẩu lần đầu, tài khoản tự đăng ký dùng ngay mật khẩu đã chọn. Chỉ sau khi xác thực mới được đọc hoặc ghi sổ lớp. Mỗi lần ghi kiểm tra phiên bản để ngăn một cửa sổ ghi đè dữ liệu mới của cửa sổ khác. Nếu máy chủ báo lỗi thì thao tác chưa được xác nhận là đã lưu.

Dùng chức năng sao lưu JSON để giữ bản sao định kỳ. Bản sao có thông tin học sinh và phụ huynh, nên lưu ở nơi riêng tư.

## Dữ liệu lâu dài

Lớp, học sinh, buổi học, điểm danh, học bù, phụ đạo, phiếu học phí, dòng thu và các lần thanh toán lưu ở các bảng riêng, đều gắn mã sổ để cách ly tài khoản. Sổ không còn bị gộp vào một dòng 2 MB. Giao diện và quy tắc học phí giữ nguyên; mở app đọc từng phần, thao tác thông thường chỉ gửi các mục thay đổi. Bản sao lưu JSON cũ vẫn nhập được; bản nhập lớn tải từng phần và chỉ thay dữ liệu sau khi nhận đủ, kiểm tra hợp lệ và lưu thành công toàn bộ.

Trong Cloudflare D1 Studio, xem `classes`, `students`, `lesson_sessions`, `attendance`, `invoices`, `invoice_items`, `payments`; `classroom_books` xác định sổ và phiên bản. Chọn đúng `book_id` khi xem. `book_cache` là bản đọc nhanh chia thành nhiều phần nhỏ, cập nhật đồng thời với các bảng; không chỉnh riêng từng bảng bằng SQL trong khi app đang dùng. Các sổ cũ trong `app_state` và `legacy_book_snapshots` giữ làm bản đối chiếu, không phải nguồn lưu đang hoạt động sau khi chuyển.

Các hạn mức Free về dung lượng, lượt đọc/ghi và lượt gọi máy chủ vẫn áp dụng, dùng chung trong tài khoản Cloudflare. Tách bảng không có nghĩa là tài nguyên không giới hạn hoặc đã kiểm thử hàng trăm người đồng thời.

## Phát triển và kiểm tra

Yêu cầu Node.js 24 trở lên. Không cần cài thư viện.

```sh
npm test
npm run build:cloudflare
# Khi đã đặt CLOUDFLARE_API_TOKEN trong môi trường:
node scripts/deploy-cloudflare.mjs
```

Đối với bản Sites cũ, trong môi trường Sites managed, dùng `sites-preview start /workspace/sites/lop-nho`. Bộ điều hợp phát triển dùng SQLite ở `.sites-runtime/preview.sqlite`, tách biệt dữ liệu thật. Tài khoản giả chỉ tồn tại ở bộ điều hợp này.

`cloudflare/auth.js` bảo vệ bản độc lập; `scripts/build-cloudflare.mjs` tạo bundle độc lập tại `dist-cloudflare/worker.mjs`. Mã sau đây phục vụ bản Sites cũ: `worker/index.js` là phần máy chủ dùng chung; `scripts/build.mjs` đóng gói các tài nguyên trong `public/` thành một Worker tại `dist/server/index.js`. Schema D1 đặt trong `drizzle/`; không tạo bảng trong lúc xử lý yêu cầu. `.openai/hosting.json` giữ nguyên danh tính Site và khai báo binding D1 `DB`. Triển khai bằng quy trình Sites, giữ đúng bản nguồn và bản đóng gói tương ứng.

## Phụ đạo cố định hàng tuần

Vào **Lịch dạy → Phụ đạo → Thêm lịch phụ đạo (chọn Cố định hàng tuần)**. Chọn học riêng/nhóm nhỏ hoặc học ghép vào lớp khác, thứ học, giờ, ngày áp dụng và các cháu cùng đơn giá mỗi buổi. Ví dụ: cháu học lớp K1 và phụ đạo riêng Chủ nhật 14:00–15:30. Lớp chính của cháu được giữ nguyên.

App tạo ngay các buổi của tháng bắt đầu. Sang tháng mới, bấm **Tạo lịch tháng** để sinh cả lịch lớp và các lịch phụ đạo đã lưu. Tạo lại không làm trùng buổi đã đổi lịch hay đã hủy. Có thể ngừng một lịch từ ngày chọn; buổi đã học/đã đổi riêng và các khoản đã thu được giữ để kiểm tra. Muốn đổi lịch lâu dài, ngừng lịch cũ từ ngày áp dụng rồi tạo lịch mới. **Buổi phụ đạo lẻ** vẫn dành cho ca phát sinh một lần.

## Giao diện phụ đạo và lịch sử học từng cháu

Vào **Lịch dạy → Phụ đạo → Thêm lịch phụ đạo**. Một form dùng chung cho hai loại **Phụ đạo lẻ** và **Cố định hàng tuần**; luôn đặt tên lịch để phân biệt lịch của từng cháu. Phụ đạo riêng hiển thị học sinh tất cả các lớp để chọn, không giới hạn theo lớp nội dung.

Khi thêm/sửa lớp, đặt **Ngày bắt đầu lớp**. Ví dụ chọn ngày 18 thì lịch tháng không sinh những ngày trước 18. Với lớp cũ đã sinh nhầm, lưu lại ngày bắt đầu đúng để loại lịch trống; buổi có ghi nhận/phiếu vẫn được giữ để kiểm tra.

Trong **Học sinh** hoặc **Học phí & khoản thu**, bấm tên cháu hoặc hàng của cháu để xem các buổi trong tháng: ngày/giờ, lớp chính/phụ đạo/học bù, nội dung, điểm danh và phí. Có nút chuyển tháng/lọc trạng thái; việc xem chi tiết không tự tạo phiếu hay thay đổi dữ liệu.

## Lớp chính, lớp phụ đạo và giờ từng thứ

**Lớp học** hiển thị cả lớp chính và lịch phụ đạo cố định hàng tuần, với nhãn riêng và danh sách học sinh/đơn giá. Lọc theo lớp phụ đạo trong Học sinh hoặc Lịch dạy để xem đúng các cháu hoặc ca tương ứng. Lịch phụ đạo lẻ tiếp tục nằm trong mục Phụ đạo.

Mỗi thứ học có giờ bắt đầu/kết thúc riêng. Các lớp cũ dùng khung giờ chung vẫn đọc được bình thường. Khi sửa giờ lớp, chỉ cập nhật buổi trống từ hôm nay chưa đổi riêng; giữ buổi đã điểm danh, có nội dung, học bù/phụ đạo hoặc đã lập phiếu. Thêm thứ mới thì bấm **Tạo lịch tháng** để bổ sung buổi. Học ghép theo giờ thực tế của lớp nhận cháu.

## Xóa và khôi phục

Nút **Xóa lớp** nằm trên thẻ lớp hoặc trong form chỉnh sửa. Với học sinh, mở hồ sơ → **Sửa thông tin** → **Xóa học sinh**. App luôn hiển thị xác nhận trước khi lưu.

- Mục chưa có bất kỳ dữ liệu liên quan nào được xóa hẳn.
- Mục đã có lịch học, điểm danh, liên kết học bù/phụ đạo hoặc phiếu thu chuyển sang **Đã lưu trữ**, có nút **Khôi phục**. Lịch sử và toàn bộ phiếu, thông báo, khoản đã đóng/công nợ được giữ nguyên. Mục Học phí vẫn hiển thị cháu có phiếu hoặc buổi đã học trong tháng.
- Ngừng tạo lịch mới; hủy các ca trống sau hôm nay phù hợp, ngừng đưa cháu vào danh sách chờ điểm danh tương lai. Các buổi đã đổi riêng hoặc có ghi nhận được giữ để kiểm tra. Lưu trữ lớp chính không tự xóa học sinh hay lớp phụ đạo.
- Khôi phục mở lại các ca trống tương lai do thao tác lưu trữ đã hủy. Buổi hủy thủ công được giữ nguyên; dùng **Tạo lịch tháng** để bổ sung lịch còn thiếu.

## Giao diện điện thoại

Bốn chỉ số tổng quan luôn xếp 2×2, lịch sắp tới thành các hàng gọn. Tiêu đề phần có chữ đậm và nền phân cách; nội dung, nút và khoảng cách thu gọn trên mobile, ô nhập giữ cỡ 16px để dễ nhập và tránh phóng to khi chạm trên iPhone. Danh sách học sinh và học phí chuyển thành thẻ có nhãn từng thông tin.

Lịch tháng trên điện thoại vừa đủ 7 cột, hiển thị ngày, dấu màu lớp và số buổi. Chạm một ngày để xem danh sách buổi học đầy đủ bên dưới, rồi mở buổi để điểm danh như thường lệ. Trên máy tính vẫn hiện tên lớp và giờ ngay trong ô lịch.
