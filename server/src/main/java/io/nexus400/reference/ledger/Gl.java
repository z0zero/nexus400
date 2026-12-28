package io.nexus400.reference.ledger;

/** GL codes the posting rules name directly. Their attributes come from the catalogue. */
public final class Gl {

    public static final String VAULT_CASH = "1010";
    public static final String TELLER_CASH = "1020";
    public static final String ATM_CASH = "1030";
    public static final String QRIS_SETTLEMENT = "1140";
    public static final String LOAN_INTEREST_RECEIVABLE = "1210";
    public static final String FX_POSITION = "1300";
    public static final String FX_POSITION_RUPIAH = "1310";
    public static final String INTER_BRANCH = "1900";
    public static final String INTEREST_PAYABLE = "2100";
    public static final String TAX_PAYABLE = "2200";
    public static final String SUSPENSE = "2300";
    public static final String OUTGOING_CLEARING = "2310";
    public static final String BILLER_SETTLEMENT = "2400";
    public static final String RETAINED_EARNINGS = "3020";
    public static final String FEE_INCOME = "4010";
    public static final String LOAN_INTEREST_INCOME = "4020";
    public static final String PENALTY_INCOME = "4030";
    public static final String CASH_OVERAGE = "4040";
    public static final String SAVINGS_INTEREST_EXPENSE = "5010";
    public static final String DEPOSIT_INTEREST_EXPENSE = "5020";
    public static final String CASH_SHORTAGE = "5030";

    private Gl() {
    }
}
