package io.nexus400.query.payment;

import io.nexus400.query.Filter;
import io.nexus400.query.PageRequest;
import io.nexus400.query.PageResult;
import io.nexus400.query.PagedQuery;
import io.nexus400.query.ReadDatabase;
import org.springframework.stereotype.Repository;

/** Outgoing payments and the parties a payment can name. */
@Repository
public class PaymentQueries {

    /** Identifiers are text, so that PO10 would sort before PO9. They only decide between orders of the same moment. */
    private static final PagedQuery<PaymentOrder> ORDERS_NEWEST_FIRST =
            new PagedQuery<>(PaymentOrder.class, PaymentOrder.COLUMNS, "v_payment_order", "created_at desc, order_id desc");
    private static final PagedQuery<VirtualAccount> VIRTUAL_ACCOUNTS =
            new PagedQuery<>(VirtualAccount.class, VirtualAccount.COLUMNS, "v_virtual_account", "va_no");
    private static final PagedQuery<Biller> BILLERS =
            new PagedQuery<>(Biller.class, "biller_code, biller_name as name", "v_biller", "biller_code");
    private static final PagedQuery<Merchant> MERCHANTS =
            new PagedQuery<>(Merchant.class, "merchant_id, merchant_name as name, city", "v_merchant", "merchant_id");

    private final ReadDatabase database;

    PaymentQueries(ReadDatabase database) {
        this.database = database;
    }

    /** @param status null for orders of every status */
    public PageResult<PaymentOrder> orders(OrderStatus status, PageRequest page) {
        return page(ORDERS_NEWEST_FIRST, new Filter().equal("order_status", status == null ? null : status.name()), page);
    }

    /** @param status null for virtual accounts of every status */
    public PageResult<VirtualAccount> virtualAccounts(VirtualAccountStatus status, PageRequest page) {
        return page(VIRTUAL_ACCOUNTS, new Filter().equal("va_status", status == null ? null : status.name()), page);
    }

    public PageResult<Biller> billers(PageRequest page) {
        return page(BILLERS, new Filter(), page);
    }

    public PageResult<Merchant> merchants(PageRequest page) {
        return page(MERCHANTS, new Filter(), page);
    }

    private <T> PageResult<T> page(PagedQuery<T> query, Filter filter, PageRequest page) {
        return database.read(jdbc -> query.page(jdbc, filter, page));
    }
}
