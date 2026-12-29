export default {
  'title': 'Internal transfer',
  'sub': 'Move money between two accounts of the bank. Nothing is posted before you confirm.',

  'from': 'Debit account',
  'to': 'Credit account',
  'amount': 'Amount, {currency}',
  'narrative': 'Description',
  'available': 'Available',
  'channel': 'Channel',
  'fee': 'Fee',

  'entries': 'Entries to post',
  'entries.short': 'Entries',
  'entries.waiting': 'The debit and credit lines appear here while you type.',

  'review': 'Review transfer',
  'review.title': 'Check the transfer',
  'post': 'Post transfer',
  'submit': 'Send for approval',
  'newTransfer': 'New transfer',

  'message.posted': 'Posted. Reference {reference}.',
  'message.replayed': 'Already posted. This is the original receipt {reference}.',

  'error.same': 'Choose a credit account that differs from the debit account.',
  'error.currency': 'The credit account is held in {to}. Choose an account in {from}.',

  'receipt.title': 'Transfer receipt',
  'receipt.sub': 'Kept under its reference. You can open or print it again at any time.',
  'receipt.reference': 'Reference',
  'receipt.posted': 'Posted at',
  'receipt.businessDate': 'Business date',
  'receipt.open': 'Open transaction',
  'receipt.reversed': 'This transfer was reversed by {reference}.',

  'panel.title': 'Internal transfer',
  'panel.review': 'Confirm transfer',
  'panel.receipt': 'Transfer receipt',
  'panel.instruction': 'Type choices, press Enter.',
  'panel.confirm': 'Press Enter to post. Press F12 to change.',
  'panel.confirmApproval': 'Press Enter to send for approval. Press F12 to change.',
  'panel.done': 'Press Enter to start a new transfer.',
} as const
