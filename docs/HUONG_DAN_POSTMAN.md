# Bắt đầu ở đây

1. Import collection này và SmartGarden.local.postman_environment.json.
2. Chọn environment **Smart Garden — Local**. Điền **username/password của web**, không dùng tài khoản MySQL hay MQTT.
3. Mở **01.01 GET — Kiểm tra dịch vụ**, bấm **Send**. Cần HTTP 200.
4. Mở **01.02 POST — Đăng nhập**, bấm **Send**. Cần HTTP 200; script tự lưu data.token vào biến token.
5. Mở nhóm **02 Đọc dữ liệu**, chọn request muốn xem và Send.

Mỗi request có mô tả: **Mục đích → Các bước trên Postman → Tham số/Body → Cách đọc response → Lỗi thường gặp**. Mở phần mô tả của request để đọc.

## Hiểu các tab
- **Params**: bộ lọc trên URL, mỗi hàng là một Key/Value.
- **Authorization**: token hoặc cách xác thực; đã được cấu hình sẵn.
- **Headers**: thông tin đi kèm request; Content-Type là application/json khi có Body JSON.
- **Body**: dữ liệu gửi đi. Chọn raw/JSON khi có nội dung; GET để none.
- **Response Body**: dữ liệu Backend thực sự trả sau Send. Đọc HTTP status, success, data/error.
- **Examples**: mẫu lưu sẵn để hiểu cấu trúc; không phải kết quả đo thật.
- **Scripts / Post-response**: kiểm tra tự động và lưu token. Test Results báo các kiểm tra này.

## Các nhóm còn lại
- Nhóm 03: đặt allowDeviceControl=true khi muốn gửi lệnh thật. LED 1 D7 mô phỏng bơm; LED 2 D5 mô phỏng đèn.
- Nhóm 04: đặt allowAccountChanges=true trước thao tác sửa tài khoản. Đổi mật khẩu và đăng xuất chạy cuối.
- Nhóm 05: API nội bộ, cần internalKey và allowInternalWrites=true; không cần để đọc cảm biến thật.
- Nhóm 06: cố ý thử lỗi; HTTP 401/400/501 là kết quả dự kiến của từng request.

Giữ các biến allow=false khi không dùng. Khi một request báo skipped, kiểm tra biến tương ứng; đó chưa phải response từ Backend. Chọn từng request, không chạy toàn bộ collection như một kịch bản mặc định.


Base URL: `http://localhost:8080/api/v1`. Hướng dẫn từng API nằm trong Description của request và mục 3.3 của báo cáo.

## Dashboard bốn thiết bị
Nhóm 03 có thêm Bật/Tắt ĐT1 (D0) và ĐT2 (D6). LDR DO chuyển sang D1, DHT11 DATA chuyển sang D2; cần nạp firmware mới. CO₂ trong DataSensor là dữ liệu mô phỏng; lọc bằng `GET /sensors?type=co2`. Xem hướng dẫn cập nhật tại `docs/DASHBOARD_4_THIET_BI.md`.
