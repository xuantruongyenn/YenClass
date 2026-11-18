# Lớp cô Yến

Ứng dụng web tiếng Việt quản lý lớp học thêm, lịch học, điểm danh, học bù, bài tập và học phí theo số buổi thực học.

- App đang chạy: https://lop-nho-hoc-phi-18b.xuantruongyen.chatgpt.site
- Kho mã nguồn riêng tư: https://github.com/xuantruongyenn/YenClass

GitHub lưu mã nguồn của app. Dữ liệu thật lưu tại cơ sở dữ liệu của Site, không nằm trong repository. Thay đổi mã trên GitHub chưa tự cập nhật bản đang chạy; cần build và triển khai qua Sites.

## Dùng ứng dụng

1. Thêm lớp với ngày học, giờ học và đơn giá mặc định; thêm học sinh với ngày bắt đầu học và đơn giá riêng.
2. Tạo lịch tháng từ lịch cố định, mở từng buổi để điểm danh và ghi nội dung/bài tập. Đổi lịch tác động lên buổi cụ thể.
3. Khi học sinh nghỉ, đặt buổi học bù liên kết với buổi nghỉ. Chỉ điểm danh có mặt mới phát sinh học phí.
4. Lập bảng học phí tháng, sao chép nội dung thông báo gửi phụ huynh rồi đánh dấu đã thông báo; ghi từng lần nhận tiền để theo dõi số còn thiếu.

Thông báo được soạn để sao chép; ứng dụng không tự gửi Zalo, SMS hoặc email. Lần đầu mở app hiển thị dữ liệu minh họa riêng để dùng thử. Bấm Bắt đầu sử dụng để tạo sổ lớp thật trống.

## Lưu trữ và quyền truy cập

Dữ liệu lưu trên Cloudflare D1 qua máy chủ, dùng chung cho người được phép mở Site. Site khởi tạo riêng tư và xác thực do nền tảng Sites quản lý. Mỗi lần ghi kiểm tra phiên bản để ngăn một cửa sổ ghi đè dữ liệu mới của cửa sổ khác. Nếu máy chủ báo lỗi thì thao tác chưa được xác nhận là đã lưu.

Dùng chức năng sao lưu JSON để giữ bản sao định kỳ. Bản sao có thông tin học sinh và phụ huynh, nên lưu ở nơi riêng tư.

## Phát triển và kiểm tra

Yêu cầu Node.js 24 trở lên. Không cần cài thư viện.

```sh
npm test
npm run build
node scripts/package.mjs
```

Trong môi trường Sites managed, dùng `sites-preview start /workspace/sites/lop-nho`. Bộ điều hợp phát triển dùng SQLite ở `.sites-runtime/preview.sqlite`, tách biệt dữ liệu thật. Tài khoản giả chỉ tồn tại ở bộ điều hợp này.

`worker/index.js` là mã máy chủ; `scripts/build.mjs` đóng gói các tài nguyên trong `public/` thành một Worker tại `dist/server/index.js`. Schema D1 đặt trong `drizzle/`; không tạo bảng trong lúc xử lý yêu cầu. `.openai/hosting.json` giữ nguyên danh tính Site và khai báo binding D1 `DB`. Triển khai bằng quy trình Sites, giữ đúng bản nguồn và bản đóng gói tương ứng.
