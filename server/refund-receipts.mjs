import { createHash } from 'node:crypto'
import { NETWORKS } from './usdt-payments.mjs'

const TOPIC = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const chains = { bep20: 56, polygon: 137, xlayer: 196, arb: 42161, arbusdc: 42161 }
const fail = () => { throw Object.assign(new Error('退款转账尚未通过独立链上核验，请继续核对原交易。'), { status: 409, code: 'REFUND_RECEIPT_UNCONFIRMED' }) }

function tronHex(address) {
  const chars = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let n = 0n
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) fail()
  for (const c of address) {
    const i = chars.indexOf(c)
    if (i < 0) fail()
    n = n * 58n + BigInt(i)
  }
  const raw = Buffer.from(n.toString(16).padStart(50, '0'), 'hex')
  const payload = raw.subarray(0, 21)
  const checksum = createHash('sha256').update(createHash('sha256').update(payload).digest()).digest().subarray(0, 4)
  if (raw.length !== 25 || payload[0] !== 65 || !checksum.equals(raw.subarray(21))) fail()
  return payload.subarray(1).toString('hex')
}

export function isRefundAddress(network, address) {
  if (network === 'trc20') {
    try { tronHex(address); return true } catch { return false }
  }
  return Object.hasOwn(chains, network) && /^0x[0-9a-fA-F]{40}$/.test(address) && !/^0x0{40}$/i.test(address) && address.toLowerCase() !== NETWORKS[network].contract.toLowerCase()
}

export async function verifyRefundReceipt(net, payout, { fetchImpl = fetch, tronApiKey = '' } = {}) {
  if (!net || net.key !== payout.network || !Number.isSafeInteger(payout.amountMicro) || payout.amountMicro <= 0 || !isRefundAddress(payout.network, payout.address) || payout.address.toLowerCase() === net.address.toLowerCase()) fail()
  async function json(url, body) {
    let response
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(tronApiKey && net.kind === 'tron' ? { 'TRON-PRO-API-KEY': tronApiKey } : {}) },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
    } catch { fail() }
    if (!response.ok || !response.body) fail()
    const chunks = []; let size = 0
    for await (const b of response.body) { size += b.length; if (size > 2000000) fail(); chunks.push(b) }
    try { return JSON.parse(Buffer.concat(chunks).toString()) } catch { fail() }
  }
  const rpc = async (method, params) => { const r = await json(net.endpoint, { jsonrpc: '2.0', id: 1, method, params }); if (r.error || !Object.hasOwn(r, 'result')) fail(); return r.result }
  const expected = BigInt(payout.amountMicro) * 10n ** BigInt(net.decimals - 6)
  let logs, block, stamp, contract, from, to
  if (net.kind === 'evm') {
    if (Number.parseInt(await rpc('eth_chainId', []), 16) !== chains[net.key]) fail()
    const receipt = await rpc('eth_getTransactionReceipt', [payout.txHash])
    const head = Number.parseInt(await rpc('eth_blockNumber', []), 16)
    block = Number.parseInt(receipt?.blockNumber, 16)
    if (receipt?.status !== '0x1' || receipt.transactionHash?.toLowerCase() !== payout.txHash || !Number.isSafeInteger(block) || !Number.isSafeInteger(head) || head - block + 1 < net.confirmations) fail()
    const canonical = await rpc('eth_getBlockByNumber', [receipt.blockNumber, false])
    if (!canonical || canonical.hash !== receipt.blockHash) fail()
    stamp = Number.parseInt(canonical.timestamp, 16) * 1000
    logs = receipt.logs; contract = net.contract.toLowerCase().replace(/^0x/, ''); from = net.address.toLowerCase().slice(2); to = payout.address.toLowerCase().slice(2)
  } else if (net.kind === 'tron') {
    const receipt = await json(new URL('/walletsolidity/gettransactioninfobyid', net.endpoint), { value: payout.txHash })
    if (receipt?.id !== payout.txHash || receipt.receipt?.result !== 'SUCCESS' || !Number.isSafeInteger(receipt.blockNumber)) fail()
    block = receipt.blockNumber; stamp = receipt.blockTimeStamp; logs = receipt.log; contract = tronHex(net.contract); from = tronHex(net.address); to = tronHex(payout.address)
  } else fail()
  if (!Array.isArray(logs) || !Number.isSafeInteger(stamp) || stamp < payout.createdAt) fail()
  const matches = logs.map((log, index) => ({ log, index })).filter(({ log }) => {
    const topics = log.topics?.map(s => String(s).toLowerCase().replace(/^0x/, ''))
    if (log.removed || String(log.address).toLowerCase().replace(/^0x/, '') !== contract || topics?.length !== 3 || topics[0] !== TOPIC || topics[1] !== from.padStart(64, '0') || topics[2] !== to.padStart(64, '0') || !/^(?:0x)?[0-9a-fA-F]{64}$/.test(log.data || '')) return false
    return BigInt('0x' + log.data.replace(/^0x/, '')) === expected
  })
  if (matches.length !== 1) fail()
  const index = net.kind === 'evm' ? Number.parseInt(matches[0].log.logIndex, 16) : matches[0].index
  if (!Number.isSafeInteger(index) || index < 0) fail()
  return { verified: true, reference: payout.network + ':' + payout.txHash + ':' + index, block }
}
