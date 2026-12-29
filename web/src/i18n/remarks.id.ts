import { dictionary } from './core'
import en from './remarks.en'

export const remarks = dictionary(en, {
  'accrual': 'Akrual bunga sampai {date}',
  'opening.deposit': 'Saldo awal deposito',
  'opening.loan': 'Saldo awal pokok pinjaman',
  'opening.position': 'Posisi awal {branch}, {currency}',
  'opening.settlement': 'Posisi awal penyelesaian',
})
