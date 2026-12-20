# Hệ thống quản trị chatbot

## 1. Tài khoản và phân quyền

Hệ thống có hai vai trò; mỗi người sử dụng một tài khoản riêng.

| Vai trò | Quyền chính |
|---|---|
| Admin | Quản lý cấu hình chatbot, tài liệu, phiên chạy thử, tài khoản CSKH và phương án vận hành; giám sát hội thoại; xem thống kê và lịch sử. |
| Nhân viên CSKH | Xem hội thoại trong phạm vi được cấp; nhận, tiếp quản, trả lời, ghi chú nội bộ, kết thúc hoặc trả hội thoại về chatbot. |

Admin áp dụng thay đổi trực tiếp, không cần người khác phê duyệt. Giao diện hiển thị theo vai trò; backend kiểm tra quyền ở từng thao tác. Link chia sẻ phiên chạy thử chỉ cấp quyền trò chuyện thử; không cấp quyền chỉnh sửa hoặc áp dụng cấu hình.

Ban đầu cấp một tài khoản Admin cho người phụ trách. Đơn vị cung cấp cấp thêm hoặc khóa Admin theo yêu cầu của đầu mối đã đăng ký. Admin quản lý tài khoản CSKH. Khóa tài khoản thu hồi phiên đăng nhập; các hội thoại còn mở được xử lý theo phương án phân công đã chọn.

Tài khoản có chức năng kích hoạt và tự đặt mật khẩu, đổi/quên mật khẩu, xác thực hai bước, xem phiên đăng nhập và đăng xuất từ xa. Đặt lại mật khẩu thu hồi các phiên hiện có. Lịch sử ghi nhận người thực hiện thao tác.

## 2. Các khu vực chức năng

Sidebar chính dùng nền than, sát mép trái và tràn hết chiều cao cửa sổ, khung ngoài vuông và icon nét mảnh; chưa có logo. Mặc định thu gọn còn icon, riêng Tổng quan mở sẵn. Hover mở tạm mà không đẩy nội dung; nút dưới cùng ghim mở hoặc thu gọn hẳn. Trước lần ghim mở hoặc thu gọn đầu tiên, mỗi mục dùng mặc định riêng. Từ lần bấm đó, tất cả mục dùng chung trạng thái người dùng chọn trong phiên hiện tại. Trên điện thoại, sidebar mở qua nút menu và đóng bằng nút dưới cùng, Escape hoặc chạm nền ngoài.

| Khu vực | Nội dung |
|---|---|
| Tổng quan | Số hội thoại, yêu cầu chờ tiếp quản và công việc đang xử lý. |
| Hội thoại / CSKH | Theo dõi, nhận, tiếp quản và xử lý hội thoại. |
| Cấu hình chatbot | Bốn tab: Thiết lập, Tài liệu, Phiên chạy thử và Lịch sử thay đổi. |
| Nhân viên CSKH | Quản lý tài khoản, trạng thái và phạm vi truy cập. |
| Thiết lập vận hành | Phương án phân công và các quy tắc vận hành được thống nhất. |
| Thống kê và lịch sử | Hiệu quả vận hành và các thay đổi quan trọng. |

### Thông báo thao tác

Thông báo ở góc trên bên phải có nền xanh bạc hà `#eef8f3`, chữ đen, góc vuông, nút × sát góc và đường đếm ngược cạnh dưới; tự đóng sau 5 giây, không hiện số giây. Biểu tượng và đường đếm ngược màu xanh khi thành công, đỏ khi lỗi. Thông báo giữ qua chuyển trang, vẫn xem/đóng được trong dialog; thông báo mới thay thông báo trước.

Lỗi đã hiển thị tại form, trường nhập hoặc khu vực thao tác thì không hiện thêm thông báo góc phải. Lỗi chưa có vị trí hiển thị tại chỗ, như đăng xuất thất bại hoặc gửi tin thất bại sau khi đã chuyển hội thoại, vẫn dùng thông báo góc phải.

Đăng nhập, đăng xuất, gửi tin nhắn, thêm ghi chú nội bộ và hủy thay đổi thiết lập không hiện thông báo thành công.

## 3. Cấu hình chatbot

Cấu hình đang vận hành là bản được chatbox thật sử dụng. Trong khu vực này có bốn tab cùng cấp: **Thiết lập**, **Tài liệu**, **Phiên chạy thử** và **Lịch sử thay đổi**. Thanh tab nền trắng cao 64 px, tab chọn có gạch chân tối; màn hình nhỏ cuộn ngang theo `design.md`. Nội dung bắt đầu ngay dưới tab bar, không có khối tiêu đề/nhãn trạng thái/mô tả lặp. Phiên đang chỉnh có khối thông tin riêng ở đầu trang để phân biệt với bản đang vận hành.

### 3.1. Thiết lập

Thiết lập có sidebar các mục Nhận diện chatbot, Lời chào, Ngôn ngữ hỗ trợ, Câu hỏi gợi ý và Giờ trực. Mỗi lần chọn hiện một mục, giữ bản nháp khi chuyển mục; không có phần xem trước chatbox.

Sidebar và nội dung nằm trong một khung chung viền mảnh, bo góc 8 px. Sidebar rộng 208 px, nền xám nhạt; các mục cách nhau 4 px và cách mép bên 10 px. Mục đang chọn có nền đậm, chữ trắng, bo góc 10 px; đường chia với nội dung liền mạch, không có mũi nhọn. Trên màn hình rộng tối đa 600 px, các mục chuyển thành ô chọn nền đậm, chữ trắng ở đầu khung và nút Hủy/Lưu nằm cuối khung.

Admin được cấu hình:

1. Tên chatbot.
2. Logo.
3. Lời chào.
4. Ngôn ngữ hỗ trợ.
5. Câu hỏi gợi ý.
6. Giờ trực: chọn ngày trong tuần, giờ bắt đầu và giờ kết thúc của từng ngày.

Chatbox dùng bảng màu cố định của giao diện. Cấu hình, phiên chạy thử và dữ liệu lịch sử không lưu tùy chọn màu.

Hệ thống tự dùng giờ Việt Nam (Asia/Ho_Chi_Minh); không có trường chọn múi giờ. Giờ trực nằm trong Thiết lập chatbot, được sao chép và chỉnh độc lập trong từng phiên chạy thử. Có thể đặt ca qua đêm; giờ bắt đầu bằng giờ kết thúc biểu thị trực cả ngày.

Lịch trực quyết định thông báo chờ nhân viên:

| Thời điểm | Cách xử lý |
|---|---|
| Trong giờ trực | Giữ yêu cầu chờ và thông báo đang kết nối với nhân viên CSKH đến khi được tiếp quản. |
| Ngoài giờ trực | Giữ yêu cầu trong hàng đợi; thông báo ngoài giờ và thời điểm bắt đầu ca tiếp theo. |
| Đến ca tiếp theo | Yêu cầu tiếp tục chờ nhận hoặc được phân công theo phương án đã chọn. |

Thông báo ngoài giờ dùng mẫu cố định, tự lấy thời gian từ lịch trực: “Hiện tại đang ngoài giờ trực. Nhân viên CSKH sẽ tiếp quản yêu cầu từ [giờ, ngày trực tiếp theo]. Bạn sẽ nhận được thông báo khi có tin nhắn từ nhân viên CSKH.” Nếu chưa có ngày trực nào, thông báo lịch tiếp theo chưa được thiết lập. Không có trường chỉnh riêng nội dung thông báo này. Admin/CSKH cần nhận biết yêu cầu được gửi ngoài giờ.

Bỏ thanh cuối form gồm trạng thái lưu/cập nhật và các nút Cấu hình mặc định, Hoàn tác, Áp dụng thay đổi ở mọi màn cấu hình. Khi có chỉnh sửa, hiện cặp nút **Hủy thay đổi / Lưu thiết lập** ở cuối sidebar thiết lập, Hủy nằm bên trái Lưu. Hủy khôi phục toàn bộ các mục về cấu hình đã lưu, không ghi lên server; cảnh báo nếu rời trang khi chưa lưu. Lưu bản đang vận hành áp dụng trực tiếp; lưu trong phiên chỉ cập nhật phiên đó. Thành công hiện thông báo nổi màu xanh, góc vuông, ở góc trên bên phải màn hình, đường viền xanh ở cạnh dưới thu ngắn dần để đếm ngược trong 5 giây rồi tự đóng, không hiện số giây, có nút đóng thủ công; không dùng thông báo cố định trong nội dung form. Tab Lịch sử thay đổi ghi nhận người, thời điểm và nội dung trước/sau; mở chi tiết ngay trong tab, không dùng dialog.

### 3.2. Tài liệu

Các mục hiển thị trong sidebar rộng 208 px, cùng khung viền mảnh bo góc 8 px với nội dung như phần Thiết lập. Sidebar nền xám nhạt; mục đang chọn nền đậm, chữ trắng, bo góc 10 px; không kèm số lượng. Trên màn hình rộng tối đa 600 px, sidebar chuyển thành ô chọn nền đậm, chữ trắng ở đầu khung. Danh sách mục tạm thời được cố định như sau:

| Mục | Nội dung |
|---|---|
| Quy tắc xử lý | Tình huống, hướng dẫn xử lý và đầu mối/phương án chuyển tiếp. |
| Thông tin chung | Thông tin cơ sở, địa chỉ, liên hệ, tiện ích và thông tin giới thiệu. |
| Các hạng phòng | Tên hạng phòng, mô tả, tiện nghi, sức chứa và hình ảnh/tài liệu kèm theo. |
| Chính sách, quy định | Chính sách lưu trú, đặt/đổi/hủy phòng và các quy định áp dụng. |

Nút **Thêm tài liệu** nằm ở đầu mọi mục, kể cả Các hạng phòng; tiêu đề hộp thêm mới dùng cùng tên. Nút không lặp trong thông báo chưa có tài liệu. Admin thêm hoặc thay thế nội dung, tài liệu và hình ảnh trong từng mục; không tự tạo mục mới. Mỗi mục có thể có nhiều nội dung/tài liệu; mỗi hạng phòng có thông tin và hình ảnh riêng.

Hiển thị trạng thái đang xử lý, đang sử dụng hoặc lỗi. Bản hiện tại tiếp tục được dùng đến khi bản thay thế sẵn sàng; thay thế lỗi không làm mất bản đang sử dụng. Lưu lịch sử từng tài liệu và hỗ trợ khôi phục thành một phiên bản mới. Admin áp dụng trực tiếp, không qua phê duyệt.

Tài liệu trong phiên chạy thử là bản sao độc lập tại thời điểm tạo. Sửa, thay thế hoặc khôi phục ở một môi trường không làm thay đổi môi trường khác.

### 3.3. Phiên chạy thử

**Danh sách và tạo phiên**

- Chọn tab **Phiên chạy thử** trong Cấu hình chatbot để mở danh sách. Màn danh sách không có nút quay lại riêng.
- Chưa có phiên thì hiển thị đúng: **Chưa có phiên chạy thử nào**.
- Nút **Tạo phiên chạy thử** nằm ở đầu danh sách, không lặp trong trạng thái rỗng. Bấm nút, đặt tên và xác nhận để tạo rồi thêm phiên vào danh sách.
- Khi tạo, sao chép toàn bộ thiết lập (bao gồm giờ trực) và tài liệu đang vận hành sang môi trường riêng của phiên.
- Có thể có nhiều phiên đồng thời. Danh sách có tên, người tạo, thời điểm tạo, trạng thái, lần hoạt động gần nhất và thời điểm dự kiến tự đóng.

**Chỉnh cấu hình và chat thử**

- Bấm vào phiên vẫn giữ tab ngoài **Phiên chạy thử** được chọn. Hiển thị theo thứ tự **Thông tin phiên → Link chatbox → Cấu hình phiên**. Khối thông tin gồm tên, trạng thái, người tạo, thời điểm tạo, hoạt động gần nhất, hạn tự đóng dự kiến và nút Áp dụng cấu hình. Link chatbox kèm Copy/Mở nằm trong khối riêng bên dưới. Cấu hình chỉ có hai tab nội bộ **Thiết lập / Tài liệu**, cùng giao diện với bản đang vận hành; không có mục lịch sử thay đổi của phiên. Chuyển tab nội bộ hoặc tải lại vẫn giữ đúng phiên. Chọn các tab ngoài khác để vào bản đang vận hành; chọn lại tab ngoài Phiên chạy thử để về danh sách. Không tạo phiên lồng trong phiên.
- Hiển thị rõ tên và trạng thái phiên; lưu cấu hình phiên không tác động tới bản thật hoặc phiên khác. Thay đổi bên ngoài không tự đồng bộ vào phiên đã tạo.
- Có ô hiển thị link truy cập chatbox của phiên và nút **Copy** cạnh link.
- Link mở chatbox với giao diện bình thường, header chỉ hiện tên chatbot và dùng đúng thiết lập/tài liệu của phiên.
- Mỗi người truy cập có phiên chat và hội thoại riêng. Hội thoại thử được cách ly khỏi hội thoại đang vận hành.
- Phiên chạy thử chỉ dùng để kiểm tra chatbot; không có chức năng xem, nhận hoặc nhắn thủ công vào hội thoại thử qua Inbox CSKH.
- Chỉ Admin được sửa hoặc áp dụng cấu hình. Người có link được trò chuyện thử trong phiên đang mở.

**Áp dụng lên cấu hình thật**

- Trong phiên có nút **Áp dụng cấu hình**. Các thay đổi chưa lưu phải được lưu trước khi áp dụng.
- Áp dụng sao chép toàn bộ thiết lập và tài liệu hiện tại của phiên lên bản đang vận hành, có kiểm tra phiên bản để tránh ghi đè thay đổi đồng thời ngoài ý muốn.
- Việc cập nhật bản thật và đóng phiên thực hiện cùng một thao tác: chỉ đóng phiên khi áp dụng thành công. Nếu lỗi hoặc có xung đột, bản thật và phiên được giữ nguyên để Admin kiểm tra lại.
- Sau khi áp dụng thành công, phiên chuyển sang đã đóng, dừng xử lý chat thử và link không tiếp tục sử dụng được. Các phiên khác giữ nguyên bản sao của mình.

**Tự động đóng**

- Phiên tự đóng sau **30 ngày liên tục** không ghi nhận thay đổi hoặc truy cập giao diện cấu hình/chatbox của phiên.
- Mỗi lần hoạt động thực tế tính lại hạn 30 ngày. Danh sách phiên, heartbeat, kiểm tra nền, xử lý AI và việc quét hết hạn không được tính là hoạt động để kéo dài hạn.
- Phiên đã đóng không được chỉnh sửa, áp dụng hay tiếp tục chat. Link hết hiệu lực ngay cả khi đang mở; phản hồi AI đang chờ bị hủy.
- Đóng phiên là thay đổi trạng thái, không phải tự xóa bản ghi lịch sử. Có thể xem lại thông tin phiên đã đóng trong danh sách.

## 4. Hội thoại và tiếp quản CSKH

Màn hình gồm danh sách, nội dung trao đổi và thông tin hỗ trợ xử lý. Nhân viên xem lịch sử, lý do bàn giao, tóm tắt nhu cầu và việc chờ; ô trả lời và ghi chú nội bộ tách riêng. Ô trả lời chỉ hiện khi người dùng đã nhận phụ trách hội thoại đang mở. Ghi chú nội bộ có thể thêm vào hội thoại đang mở mà không cần nhận hoặc tiếp quản, kể cả khi bot hay nhân viên khác đang xử lý. Công cụ nhận/tiếp quản, trả hàng đợi, trả bot và kết thúc nằm trong header tên khách. Header không hiện badge; nền header đổi theo trạng thái: Chatbot tím, yêu cầu tiếp nhận đỏ, đã tiếp nhận xanh lá, đã kết thúc xám. Badge trạng thái tiếp tục hiển thị trong danh sách hội thoại.

Bốn ô **Tất cả**, **Yêu cầu tiếp nhận**, **Chatbot**, **Đã kết thúc** xếp lưới 2×2 ở đầu cột danh sách hội thoại. Mỗi ô có biểu tượng; ô đang chọn có viền/nền nổi bật. Các ô nằm trong cột danh sách, phần chat bắt đầu từ đầu vùng nội dung. Chỉ Yêu cầu tiếp nhận và Chatbot hiện số lượng bằng số trắng, in đậm trong ô tròn nền đỏ ở góc trên bên phải nhãn tab, kiểu số thông báo; ô tự giãn theo số lượng chữ số. Ô tìm kiếm nằm bên dưới các ô phân loại. Yêu cầu tiếp nhận gồm hội thoại đang chờ nhân viên; Chatbot gồm hội thoại đang mở do chatbot phụ trách. Đã kết thúc chỉ liệt kê hội thoại đã đóng. Hội thoại đã nhận hoặc kết thúc cũng được xem trong Tất cả. Tải lại hoặc điều hướng tiến/lùi giữ tab đang chọn.

Các ô nhập văn bản, mật khẩu và nội dung nhiều dòng không có nút × xóa nhanh. Nội dung được sửa hoặc xóa trực tiếp bằng bàn phím; các nút tìm kiếm, hiện/ẩn mật khẩu và gửi tin vẫn được giữ.

Cột bên phải gồm hai tab **Ghi chú** và **Lịch sử trạng thái**. Ghi chú và lịch sử xếp từ cũ đến mới, mỗi lần vào trang hoặc tải lại đều tự cuộn xuống mục mới nhất; vị trí đọc chỉ được nhớ riêng theo hội thoại và tab trong cùng lượt mở trang. Lịch sử hiển thị thay đổi, gồm người thực hiện (nhân viên, khách, chatbot hoặc hệ thống), thời điểm, trạng thái trước/sau, thay đổi người phụ trách và lý do nếu có. Cập nhật trực tiếp, tải thêm lịch sử cũ và chỉ hiển thị cho tài khoản nội bộ. Chuyển tab giữ bản nháp ghi chú.

Luồng: yêu cầu tiếp quản → chờ nhân viên → tiếp quản → xử lý → kết thúc hoặc trả lại chatbot. Mỗi hội thoại có một người phụ trách chính. Chatbot dừng khi nhân viên tiếp quản, kể cả phản hồi đang chờ. Kết thúc và trả quyền về chatbot là hai thao tác riêng. Ghi chú chỉ hiện nội bộ.

## 5. Thiết lập vận hành

### 5.1. Phân công hội thoại

Thiết kế hỗ trợ hai phương án, lựa chọn khi triển khai từng khách hàng:

| Phương án | Cách hoạt động |
|---|---|
| Hàng đợi chung | Nhân viên tự nhận và tiếp quản hội thoại chờ. |
| Phân công tự động | Giao theo quy tắc thống nhất, ví dụ trạng thái sẵn sàng hoặc số hội thoại đang xử lý. |

Đã được giao không đồng nghĩa đã tiếp quản. Cần đưa hội thoại về hàng đợi hoặc tự phân công lại khi nhân viên không thể tiếp tục; quy tắc chốt theo khách hàng. Không có phương án điều phối thủ công trong phạm vi hiện tại. Giờ trực được cấu hình tại mục 3.1.

## 6. Thống kê, lịch sử và nội dung cần chốt theo khách hàng

Thống kê gồm số hội thoại, yêu cầu chờ, thời gian chờ và kết quả xử lý. Lịch sử ghi nhận người, thời điểm và nội dung thay đổi thiết lập, tài liệu, phiên chạy thử và tài khoản.

Khi triển khai cần thống nhất quy định tài liệu, phương án/quy tắc phân công, phạm vi hội thoại CSKH được xem, kênh thông báo tin mới cho khách và các chỉ số thống kê cụ thể. Cơ chế áp dụng phiên chạy thử lên bản thật được quy định tại mục 3.3.
