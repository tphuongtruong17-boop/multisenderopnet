// ================================================================
//  Tests cho MultiSender — dùng @btc-vision/unit-test-framework
//  Chạy: npm test
// ================================================================
import { Address, BinaryWriter } from '@btc-vision/transaction';
import { Blockchain }           from '@btc-vision/unit-test-framework';
import { MultiSenderContract }  from './MultiSenderRuntime.js';

// Địa chỉ test trên Regtest
const DEPLOYER_ADDR = 'bcrt1pe0slk2klsxckhf90hvu8g0688rxt9qts6thuxk3u4ymxeejw53gs0xjlhn';
const ALICE_ADDR    = 'bcrt1qxyp1r8f2kpd78yk6exjqs7k9uzwqc3q3q3q3q3';
const BOB_ADDR      = 'bcrt1qabcdefghijklmnopqrstuvwxyz0123456789ab';
const CONTRACT_ADDR = 'bcrt1pcontract0000000000000000000000000000000';

describe('MultiSender Contract', () => {
    let contract: MultiSenderContract;

    beforeEach(async () => {
        Blockchain.dispose();
        Blockchain.clearContracts();

        contract = new MultiSenderContract(
            new Address(CONTRACT_ADDR),
            new Address(DEPLOYER_ADDR),
        );

        // Mô phỏng deploy
        await contract.init();
        Blockchain.register(CONTRACT_ADDR, contract);
    });

    afterEach(() => {
        contract.dispose();
    });

    // ── Test 1: multiSendBTC cơ bản ─────────────────────────
    it('multiSendBTC: gửi đến 2 địa chỉ thành công', async () => {
        const sender = new Address(DEPLOYER_ADDR);

        // Tạo calldata
        // [u32: 2] [addr1][amount1] [addr2][amount2]
        const calldata = new BinaryWriter();
        calldata.writeU32(2);

        calldata.writeAddress(new Address(ALICE_ADDR));
        calldata.writeU256(10_000n); // 10,000 sat

        calldata.writeAddress(new Address(BOB_ADDR));
        calldata.writeU256(20_000n); // 20,000 sat

        // Tổng = 30,000 sat + fee (max(30*10/10000, 546)) = 546 sat
        // Cần gửi ít nhất 30,546 sat
        const result = await contract.multiSendBTC(
            sender,
            calldata.getBuffer(),
            BigInt(31_000) // satoshi đính kèm
        );

        expect(result.success).toBe(true);
        expect(result.events.length).toBe(1);
        expect(result.events[0].type).toBe('MultiSendBTC');
    });

    // ── Test 2: thiếu BTC → Revert ──────────────────────────
    it('multiSendBTC: thiếu BTC → throw Revert', async () => {
        const sender = new Address(DEPLOYER_ADDR);
        const calldata = new BinaryWriter();
        calldata.writeU32(1);
        calldata.writeAddress(new Address(ALICE_ADDR));
        calldata.writeU256(100_000n); // 100k sat

        // Gửi chỉ 500 sat → không đủ
        await expect(
            contract.multiSendBTC(sender, calldata.getBuffer(), BigInt(500))
        ).rejects.toThrow('Insufficient BTC');
    });

    // ── Test 3: quá nhiều người nhận ─────────────────────────
    it('multiSendBTC: >200 recipients → Revert', async () => {
        const sender = new Address(DEPLOYER_ADDR);
        const calldata = new BinaryWriter();
        calldata.writeU32(201); // vượt giới hạn MAX_RECIPIENTS

        for (let i = 0; i < 201; i++) {
            calldata.writeAddress(new Address(ALICE_ADDR));
            calldata.writeU256(1000n);
        }

        await expect(
            contract.multiSendBTC(sender, calldata.getBuffer(), BigInt(300_000))
        ).rejects.toThrow('Exceeds max recipients');
    });

    // ── Test 4: getFee view ──────────────────────────────────
    it('getFee: trả về 10 basis points', async () => {
        const fee = await contract.getFee();
        expect(fee).toBe(10); // 0.1%
    });

    // ── Test 5: txCount tăng sau mỗi TX ──────────────────────
    it('txCount: tăng sau multiSendBTC', async () => {
        const countBefore = await contract.getTxCount();
        expect(countBefore).toBe(0n);

        const sender = new Address(DEPLOYER_ADDR);
        const calldata = new BinaryWriter();
        calldata.writeU32(1);
        calldata.writeAddress(new Address(ALICE_ADDR));
        calldata.writeU256(1000n);

        await contract.multiSendBTC(sender, calldata.getBuffer(), BigInt(2000));

        const countAfter = await contract.getTxCount();
        expect(countAfter).toBe(1n);
    });

    // ── Test 6: withdrawFees chỉ deployer ────────────────────
    it('withdrawFees: non-deployer bị từ chối', async () => {
        const attacker = new Address(ALICE_ADDR);
        const calldata = new BinaryWriter();
        calldata.writeAddress(new Address(ALICE_ADDR));

        await expect(
            contract.withdrawFees(attacker, calldata.getBuffer())
        ).rejects.toThrow('Unauthorized');
    });
});
