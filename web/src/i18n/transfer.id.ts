import { dictionary } from './core'
import en from './transfer.en'

export const transfer = dictionary(en, {
  'title': 'Transfer internal',
  'sub': 'Memindahkan dana antar dua rekening di bank ini. Tidak ada yang dibukukan sebelum Anda mengonfirmasi.',

  'from': 'Rekening debit',
  'to': 'Rekening kredit',
  'amount': 'Jumlah, {currency}',
  'narrative': 'Keterangan',
  'available': 'Tersedia',
  'channel': 'Kanal',
  'fee': 'Biaya',

  'entries': 'Entri yang akan dibukukan',
  'entries.short': 'Entri',
  'entries.waiting': 'Baris debit dan kredit muncul di sini saat Anda mengetik.',

  'review': 'Periksa transfer',
  'review.title': 'Periksa transfer',
  'post': 'Bukukan transfer',
  'submit': 'Kirim untuk disetujui',
  'newTransfer': 'Transfer baru',

  'message.posted': 'Dibukukan. Referensi {reference}.',
  'message.replayed': 'Sudah dibukukan sebelumnya. Ini bukti aslinya, {reference}.',

  'error.same': 'Pilih rekening kredit yang berbeda dari rekening debit.',
  'error.currency': 'Rekening kredit memakai mata uang {to}. Pilih rekening dalam {from}.',

  'receipt.title': 'Bukti transfer',
  'receipt.sub': 'Tersimpan dengan referensinya. Anda dapat membuka atau mencetaknya lagi kapan saja.',
  'receipt.reference': 'Referensi',
  'receipt.posted': 'Waktu pembukuan',
  'receipt.businessDate': 'Tanggal pembukuan',
  'receipt.open': 'Buka transaksi',
  'receipt.reversed': 'Transfer ini dibalik oleh {reference}.',

  'panel.title': 'Transfer Internal',
  'panel.review': 'Konfirmasi Transfer',
  'panel.receipt': 'Bukti Transfer',
  'panel.instruction': 'Isi pilihan, lalu tekan Enter.',
  'panel.confirm': 'Tekan Enter untuk membukukan. Tekan F12 untuk mengubah.',
  'panel.confirmApproval': 'Tekan Enter untuk meminta persetujuan. Tekan F12 untuk mengubah.',
  'panel.done': 'Tekan Enter untuk memulai transfer baru.',
})
