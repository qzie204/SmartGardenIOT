# Smart Garden API và Postman

1. Import `SmartGarden.postman_collection.json` và `SmartGarden.local.postman_environment.json`.
2. Chọn environment **Smart Garden — Local**. Điền username/password của tài khoản đã đăng ký.
3. Chạy nhóm **01 Kiểm tra và đăng nhập**. Login tự lưu token.
4. Chạy nhóm **02 Đọc dữ liệu** hoặc chọn từng request.
5. Muốn gửi lệnh thật: đặt allowDeviceControl=true. Muốn sửa tài khoản: allowAccountChanges=true. API nội bộ: allowInternalWrites=true và điền internalKey.
6. Không chạy toàn bộ collection như một kịch bản mặc định. Đổi mật khẩu và đăng xuất chạy cuối; sau đó đăng nhập lại.
7. Đặt request timeout từ 30 giây khi điều khiển hai thiết bị. Nếu MQTT hoặc thiết bị offline, request điều khiển trả 503; không có ACK trả 504.

Base URL: http://localhost:8080/api/v1. Chi tiết request, tham số, mã lỗi và WebSocket nằm trong TaiLieu_API_Postman_SmartGarden.docx. Ví dụ JSON là minh họa cấu trúc; không chứa bí mật thật.

WebSocket: tạo request riêng đến ws://localhost:8080/ws, gửi {"type":"auth","token":"<JWT>"} trong 5 giây. HTTP collection không chứa WebSocket/MQTT request.

## Kiểm tra bản phát hành

21 request và 60 kiểm tra assertion đã chạy thành công bằng harness HTTP thực thi script collection, trên SQLite và MQTT broker cô lập. Không gửi lệnh thử tới phần cứng đang sử dụng. Bộ test backend đạt 18/18. Đây không phải bản ghi thao tác trong giao diện Postman.

Tham khảo [Postman pm.execution.skipRequest](https://learning.postman.com/docs/tests-and-scripts/write-scripts/postman-sandbox-reference/pm-execution/) cho script bỏ qua request khi biến allow chưa bật.
