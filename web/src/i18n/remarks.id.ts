import { dictionary } from './core'
import en from './remarks.en'

export const remarks = dictionary(en, {
  'accrual': 'Akrual bunga sampai {date}',
  'arrival': '{rail} dari {who}',
  'buys': 'Nasabah membeli {currency} dengan kurs {rate}',
  'instalment': 'Angsuran {number} dari {account}',
  'instalmentDue': 'Angsuran {number} dari {account}, jatuh tempo {date}',
  'maturity': 'Deposito jatuh tempo {date}',
  'opening.deposit': 'Saldo awal deposito',
  'opening.loan': 'Saldo awal pokok pinjaman',
  'opening.position': 'Posisi awal {branch}, {currency}',
  'opening.settlement': 'Posisi awal penyelesaian',
  'payoff': 'Pelunasan {account}',
  'payroll': 'Penggajian {batch}',
  'returned': 'Suspense {item} dikembalikan',
  'credited': 'Suspense {item} dikreditkan',
  'reversal': 'Pembalikan {reference}: {reason}',
  'reversal.rejected': 'Ditolak jaringan: {order}',
  'reversal.withdrawn': 'Penyelesaian ditarik kembali: {order}',
  'sells': 'Nasabah menjual {currency} dengan kurs {rate}',
  'sent': '{rail} ke {who}',
  'settlement': 'Penyelesaian {order}',
  'virtual': 'Virtual account {number}',
  'yearEnd': 'Tutup buku akhir tahun {year}',
})
