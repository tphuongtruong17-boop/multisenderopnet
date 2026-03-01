import { u256 } from '@btc-vision/as-bignum/assembly';
import {
    Address,
    ADDRESS_BYTE_LENGTH,
    BytesWriter,
    NetEvent,
    U256_BYTE_LENGTH,
} from '@btc-vision/btc-runtime/runtime';

// ================================================================
//  Event phát ra mỗi khi multiSendToken() được gọi thành công
// ================================================================
export class MultiSendTokenEvent extends NetEvent {
    constructor(
        sender:      Address,
        token:       Address,
        recipients:  Address[],
        amounts:     u256[],
        totalTokens: u256,
    ) {
        const count: i32 = recipients.length;

        const size: i32 =
            ADDRESS_BYTE_LENGTH +              // sender
            ADDRESS_BYTE_LENGTH +              // token contract
            4 +                                // count
            ADDRESS_BYTE_LENGTH * count +      // recipients
            U256_BYTE_LENGTH * count +         // amounts
            U256_BYTE_LENGTH;                  // totalTokens

        const writer = new BytesWriter(size);
        writer.writeAddress(sender);
        writer.writeAddress(token);
        writer.writeU32(count as u32);

        for (let i: i32 = 0; i < count; i++) {
            writer.writeAddress(recipients[i]);
        }
        for (let i: i32 = 0; i < count; i++) {
            writer.writeU256(amounts[i]);
        }

        writer.writeU256(totalTokens);

        super('MultiSendToken', writer);
    }
}
