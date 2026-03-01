import { u256 } from '@btc-vision/as-bignum/assembly';
import {
    Address,
    ADDRESS_BYTE_LENGTH,
    Blockchain,
    BytesWriter,
    Calldata,
    encodeSelector,
    OP_NET,
    Revert,
    Selector,
    StoredU256,
    U256_BYTE_LENGTH,
} from '@btc-vision/btc-runtime/runtime';
import { MultiSendBTCEvent } from '../events/MultiSendBTCEvent';
import { MultiSendTokenEvent } from '../events/MultiSendTokenEvent';

// ================================================================
//  OP_NET MultiSender Contract v1.0.0 (AssemblyScript)
//
//  Gửi BTC hoặc OP-20 token đến nhiều địa chỉ trong 1 TX.
//  Deploy qua OP_WALLET Extension tại: https://opnet.org
//  Testnet faucet: https://faucet.opnet.org
// ================================================================

@final
export class MultiSender extends OP_NET {
    // ── Storage Pointers ──────────────────────────────────────
    // Mỗi biến trạng thái cần một pointer duy nhất (u16)
    private readonly POINTER_TOTAL_SENT: u16  = 1;
    private readonly POINTER_TX_COUNT:   u16  = 2;
    private readonly POINTER_OWNER:      u16  = 3;

    // Phí giao dịch: 10 basis points = 0.1%
    // Dùng integer, KHÔNG dùng float (non-deterministic!)
    private readonly FEE_BPS: u64 = 10;
    private readonly BPS_DENOM: u64 = 10000;

    // Giới hạn người nhận mỗi TX
    private readonly MAX_RECIPIENTS: i32 = 200;

    // Persistent storage
    private _totalSent: StoredU256 = new StoredU256(this.POINTER_TOTAL_SENT, u256.Zero);
    private _txCount:   StoredU256 = new StoredU256(this.POINTER_TX_COUNT,   u256.Zero);

    public constructor() {
        super();
        // QUAN TRỌNG: constructor chạy MỖI LẦN contract được gọi.
        // KHÔNG khởi tạo state ở đây. Dùng onDeployment() thay thế.
    }

    // Chạy DUY NHẤT một lần khi deploy — giống constructor trong Solidity
    public override onDeployment(_calldata: Calldata): void {
        // Không cần khởi tạo gì thêm — StoredU256 tự default về Zero
        Blockchain.log('MultiSender deployed successfully');
    }

    // ── Router: điều hướng calldata đến các hàm ───────────────
    public override callMethod(method: Selector, calldata: Calldata): BytesWriter {
        switch (method) {
            case encodeSelector('multiSendBTC()'):
                return this.multiSendBTC(calldata);

            case encodeSelector('multiSendToken()'):
                return this.multiSendToken(calldata);

            case encodeSelector('withdrawFees()'):
                return this.withdrawFees(calldata);

            case encodeSelector('totalSent()'):
                return this.totalSent();

            case encodeSelector('txCount()'):
                return this.txCount();

            case encodeSelector('getFee()'):
                return this.getFee();

            default:
                throw new Revert('Unknown method selector');
        }
    }

    // ── View functions (read-only, không cần calldata) ─────────
    public override callView(method: Selector, _calldata: Calldata): BytesWriter {
        switch (method) {
            case encodeSelector('totalSent()'):
                return this.totalSent();

            case encodeSelector('txCount()'):
                return this.txCount();

            case encodeSelector('getFee()'):
                return this.getFee();

            default:
                throw new Revert('Unknown view selector');
        }
    }

    // ================================================================
    //  multiSendBTC — gửi BTC native đến nhiều địa chỉ
    //
    //  Calldata layout:
    //   [u32: count]
    //   [count * (Address + u256): recipients + amounts (satoshi)]
    // ================================================================
    private multiSendBTC(calldata: Calldata): BytesWriter {
        const count: i32 = calldata.readU32() as i32;

        if (count <= 0) throw new Revert('No recipients');
        if (count > this.MAX_RECIPIENTS) throw new Revert('Exceeds max recipients');

        // Đọc tất cả địa chỉ và số lượng
        const recipients: Address[] = new Array<Address>(count);
        const amounts:    u256[]    = new Array<u256>(count);
        let   totalSats:  u256      = u256.Zero;

        for (let i: i32 = 0; i < count; i++) {
            recipients[i] = calldata.readAddress();
            amounts[i]    = calldata.readU256();

            // Kiểm tra overflow trước khi cộng
            const prev = totalSats;
            totalSats  = totalSats.add(amounts[i]);
            if (totalSats.lt(prev)) throw new Revert('Overflow in total calculation');
        }

        // Tính phí: totalSats * FEE_BPS / BPS_DENOM
        // Dùng integer arithmetic, không float
        const feeNumerator: u256 = totalSats.mul(u256.fromU64(this.FEE_BPS));
        const fee: u256 = feeNumerator.div(u256.fromU64(this.BPS_DENOM));

        // Phí tối thiểu = 546 sat (dust limit)
        const dustLimit: u256 = u256.fromU64(546);
        const actualFee: u256 = fee.gt(dustLimit) ? fee : dustLimit;

        const totalRequired: u256 = totalSats.add(actualFee);

        // Kiểm tra giá trị BTC đính kèm trong TX
        if (Blockchain.tx.value.lt(totalRequired)) {
            throw new Revert(
                'Insufficient BTC. Required: ' + totalRequired.toString() +
                ' sat, Sent: ' + Blockchain.tx.value.toString() + ' sat'
            );
        }

        // Thực hiện chuyển khoản đến từng người nhận
        for (let i: i32 = 0; i < count; i++) {
            Blockchain.transfer(recipients[i], amounts[i]);
        }

        // Hoàn trả tiền thừa cho người gửi (nếu vượt quá totalRequired)
        const excess: u256 = Blockchain.tx.value.sub(totalRequired);
        if (excess.gt(dustLimit)) {
            Blockchain.transfer(Blockchain.tx.origin, excess);
        }

        // Cập nhật thống kê
        this._totalSent.set(this._totalSent.get().add(totalSats));
        this._txCount.set(this._txCount.get().add(u256.One));

        // Emit event
        this.emitEvent(
            new MultiSendBTCEvent(
                Blockchain.tx.origin,
                recipients,
                amounts,
                totalSats,
                actualFee
            )
        );

        const writer = new BytesWriter(1);
        writer.writeBoolean(true);
        return writer;
    }

    // ================================================================
    //  multiSendToken — gửi OP-20 token đến nhiều địa chỉ
    //
    //  Calldata layout:
    //   [Address: tokenContract]
    //   [u32: count]
    //   [count * (Address + u256): recipients + amounts]
    //
    //  Người dùng phải approve() cho MultiSender contract trước!
    // ================================================================
    private multiSendToken(calldata: Calldata): BytesWriter {
        const tokenAddress: Address = calldata.readAddress();
        const count: i32            = calldata.readU32() as i32;

        if (count <= 0) throw new Revert('No recipients');
        if (count > this.MAX_RECIPIENTS) throw new Revert('Exceeds max recipients');

        const recipients: Address[] = new Array<Address>(count);
        const amounts:    u256[]    = new Array<u256>(count);
        let   totalTokens: u256     = u256.Zero;

        for (let i: i32 = 0; i < count; i++) {
            recipients[i]  = calldata.readAddress();
            amounts[i]     = calldata.readU256();

            const prev = totalTokens;
            totalTokens = totalTokens.add(amounts[i]);
            if (totalTokens.lt(prev)) throw new Revert('Overflow');
        }

        // Gọi cross-contract: transferFrom(sender → this contract)
        // Người dùng phải đã approve totalTokens trước
        const transferFromCalldata = new BytesWriter(
            ADDRESS_BYTE_LENGTH * 2 + U256_BYTE_LENGTH
        );
        transferFromCalldata.writeAddress(Blockchain.tx.origin); // from
        transferFromCalldata.writeAddress(Blockchain.contractAddress); // to
        transferFromCalldata.writeU256(totalTokens);

        Blockchain.call(
            tokenAddress,
            encodeSelector('transferFrom()'),
            transferFromCalldata
        );

        // Phân phối token đến từng người nhận
        for (let i: i32 = 0; i < count; i++) {
            const transferCalldata = new BytesWriter(
                ADDRESS_BYTE_LENGTH + U256_BYTE_LENGTH
            );
            transferCalldata.writeAddress(recipients[i]);
            transferCalldata.writeU256(amounts[i]);

            Blockchain.call(
                tokenAddress,
                encodeSelector('transfer()'),
                transferCalldata
            );
        }

        this._txCount.set(this._txCount.get().add(u256.One));

        this.emitEvent(
            new MultiSendTokenEvent(
                Blockchain.tx.origin,
                tokenAddress,
                recipients,
                amounts,
                totalTokens
            )
        );

        const writer = new BytesWriter(1);
        writer.writeBoolean(true);
        return writer;
    }

    // ================================================================
    //  withdrawFees — chỉ deployer có thể rút phí tích lũy
    // ================================================================
    private withdrawFees(calldata: Calldata): BytesWriter {
        // Chỉ người deploy contract có quyền rút
        this.onlyDeployer(Blockchain.tx.sender);

        const to: Address = calldata.readAddress();

        const contractBalance = Blockchain.getBalance(Blockchain.contractAddress);
        if (contractBalance.lte(u256.Zero)) {
            throw new Revert('No fees to withdraw');
        }

        Blockchain.transfer(to, contractBalance);

        const writer = new BytesWriter(U256_BYTE_LENGTH);
        writer.writeU256(contractBalance);
        return writer;
    }

    // ── View functions ─────────────────────────────────────────

    private totalSent(): BytesWriter {
        const writer = new BytesWriter(U256_BYTE_LENGTH);
        writer.writeU256(this._totalSent.get());
        return writer;
    }

    private txCount(): BytesWriter {
        const writer = new BytesWriter(U256_BYTE_LENGTH);
        writer.writeU256(this._txCount.get());
        return writer;
    }

    private getFee(): BytesWriter {
        // Trả về FEE_BPS (basis points)
        const writer = new BytesWriter(4);
        writer.writeU32(this.FEE_BPS as u32);
        return writer;
    }
}
