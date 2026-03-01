import { u256 } from '@btc-vision/as-bignum/assembly';
import {
    Address,
    ADDRESS_BYTE_LENGTH,
    BytesWriter,
    NetEvent,
    U256_BYTE_LENGTH,
} from '@btc-vision/btc-runtime/runtime';

// ================================================================
//  Event phát ra mỗi khi multiSendBTC() được gọi thành công
//
//  Layout (bytes):
//   [Address: sender]          — 32 bytes
//   [u32:     count]           — 4 bytes
//   [count * Address]          — 32 * count bytes
//   [count * u256]             — 32 * count bytes
//   [u256:    totalSent]       — 32 bytes
//   [u256:    fee]             — 32 bytes
// ================================================================
export class MultiSendBTCEvent extends NetEvent {
    constructor(
        sender:     Address,
        recipients: Address[],
        amounts:    u256[],
        totalSent:  u256,
        fee:        u256,
    ) {
        const count: i32 = recipients.length;

        // Tính tổng bytes cần thiết
        const size: i32 =
            ADDRESS_BYTE_LENGTH +              // sender
            4 +                                // count (u32)
            ADDRESS_BYTE_LENGTH * count +      // recipients
            U256_BYTE_LENGTH * count +         // amounts
            U256_BYTE_LENGTH +                 // totalSent
            U256_BYTE_LENGTH;                  // fee

        const writer = new BytesWriter(size);
        writer.writeAddress(sender);
        writer.writeU32(count as u32);

        for (let i: i32 = 0; i < count; i++) {
            writer.writeAddress(recipients[i]);
        }
        for (let i: i32 = 0; i < count; i++) {
            writer.writeU256(amounts[i]);
        }

        writer.writeU256(totalSent);
        writer.writeU256(fee);

        // 'MultiSendBTC' là tên event — dùng để index/query
        super('MultiSendBTC', writer);
    }
}
