import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksForConfirmation, isCustomerAssent } from '../src/modules/conversations/confirmation';

test('natural unconditional assent is accepted without a required literal phrase',()=>{
  for(const text of ['OK!','Đồng ý ạ','Vâng ạ','Mình xác nhận nhé','Chốt giúp mình nhé','Confirm','👍','👍🏽'])
    assert.equal(isCustomerAssent(text),true,text);
  for(const text of ['ok nhưng đổi ngày','không đồng ý','nếu giảm giá thì đồng ý','đồng ý không?','đồng ý?',
    'cho mình hỏi thêm','đã thanh toán','👍 nhưng đổi thành 10 người'])
    assert.equal(isCustomerAssent(text),false,text);
});

test('model-written confirmation questions are distinguished from status and information requests',()=>{
  for(const text of ['Nhà xin xác nhận phương án đặt phòng: 2 đêm. Nếu đồng ý đúng phương án này, Bạn xác nhận giúp Nhà nhé.',
    'Bạn gửi “OK” để Nhà giữ lịch nhé.','Bạn có muốn Nhà giữ chỗ cho mình không?',
    'Bạn xác nhận giúp Nhà để cập nhật số khách nhé.',
    'Không cần xác nhận lại. Bạn xác nhận phương án này nhé.'])
    assert.equal(asksForConfirmation(text),true,text);
  for(const text of ['Đặt phòng đã được xác nhận.','Bạn không cần xác nhận lại phương án cũ ạ.',
    'Nhà đã cập nhật thành 9 khách.','Bạn cho Nhà xin tên và số điện thoại nhé.',
    'Nhà đang chờ cổng thanh toán xác nhận giao dịch.'])
    assert.equal(asksForConfirmation(text),false,text);
});
