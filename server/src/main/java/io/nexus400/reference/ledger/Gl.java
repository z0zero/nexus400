package io.nexus400.reference.ledger;

/** GL codes the posting rules name directly. Their attributes come from the catalogue. */
public final class Gl {

    public static final String VAULT_CASH = "1010";
    public static final String TELLER_CASH = "1020";
    public static final String LOAN_INTEREST_RECEIVABLE = "1210";
    public static final String INTER_BRANCH = "1900";
    public static final String INTEREST_PAYABLE = "2100";
    public static final String SUSPENSE = "2300";
    public static final String OUTGOING_CLEARING = "2310";
    public static final String FEE_INCOME = "4010";
    public static final String CASH_OVERAGE = "4040";
    public static final String CASH_SHORTAGE = "5030";

    private Gl() {
    }
}
