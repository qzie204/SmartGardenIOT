# Dashboard bốn thiết bị

## Sơ đồ chân NodeMCU ESP8266

| Thành phần | Chân board | GPIO | Lệnh API/MQTT |
| --- | --- | --- | --- |
| Máy bơm / LED 1 | D7 | 13 | led1 / led1_on, led1_off |
| Đèn / LED 2 | D5 | 14 | led2 / led2_on, led2_off |
| ĐT1 | D0 | 16 | dt1 / dt1_on, dt1_off |
| ĐT2 | D6 | 12 | dt2 / dt2_on, dt2_off |
| LDR, ngõ DO | D1 | 5 | light: 0 hoặc 1 |
| DHT11, DATA | D2 | 4 | temperature, humidity |

CO₂ không có chân kết nối: backend tạo dữ liệu mô phỏng 400–1000 ppm khi nhận gói cảm biến hợp lệ. Bản ghi được lưu trong database và gắn `simulated: true`. Dashboard và DataSensor luôn ghi rõ “mô phỏng”. Dữ liệu cũ không được bổ sung CO₂ ngược về quá khứ.

## Áp dụng

1. Với MySQL, chạy `npm.cmd run db:init` tại thư mục dự án để thêm danh mục CO₂, ĐT1, ĐT2. Lệnh không xóa bản ghi cũ. Với SQLite, cấu trúc cũ được nâng cấp tự động lúc khởi động.
2. Dừng backend cũ rồi chạy `npm.cmd start`.
3. Đấu LDR/DHT11 theo bảng mới và nạp `firmware/SmartGarden/SmartGarden.ino` lên board NodeMCU 1.0 (ESP-12E Module). Giữ thông tin Wi-Fi/MQTT trong `config.h` của bạn. Code đổi chân không tự cập nhật board đã nạp trước đó.
4. Tải lại web. Khi board gửi dữ liệu, bốn ô chỉ số được cập nhật; History lọc được cả bốn thiết bị; DataSensor có bộ lọc CO₂.

## Thử bằng Postman

Đăng nhập, chọn environment rồi đặt `allowDeviceControl=true`. Gửi `POST {{baseUrl}}/devices/control` với một trong các body:

```json
{"dt1": "on"}
```

```json
{"dt2": "off"}
```

Backend đợi phản hồi `dt1_on_ok` hoặc `dt2_off_ok` rồi mới báo thành công. Có thể gửi cả bốn khóa trong một body; backend thực hiện tuần tự và dừng tại lệnh thất bại. Chỉ những lệnh đã thực hiện mới có trong response và History.

Bốn biểu đồ ở trên lần lượt là CO₂ (mô phỏng), nhiệt độ, độ ẩm và ánh sáng. Mỗi biểu đồ có một đường và thang đo riêng. Bố cục desktop thu gọn trong một màn hình; điện thoại vẫn cuộn dọc.
