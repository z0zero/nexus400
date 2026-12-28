package io.nexus400.api.payment;

import io.nexus400.api.web.Paging;
import io.nexus400.query.PageResult;
import io.nexus400.query.payment.Biller;
import io.nexus400.query.payment.Merchant;
import io.nexus400.query.payment.OrderStatus;
import io.nexus400.query.payment.PaymentOrder;
import io.nexus400.query.payment.PaymentQueries;
import io.nexus400.query.payment.VirtualAccount;
import io.nexus400.query.payment.VirtualAccountStatus;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/payments")
class PaymentController {

    private final PaymentQueries payments;

    PaymentController(PaymentQueries payments) {
        this.payments = payments;
    }

    @GetMapping("/orders")
    @PreAuthorize("hasAuthority('journal:read')")
    PageResult<PaymentOrder> orders(@RequestParam(required = false) OrderStatus status, @Valid Paging paging) {
        return payments.orders(status, paging.request());
    }

    @GetMapping("/virtual-accounts")
    @PreAuthorize("hasAuthority('account:read')")
    PageResult<VirtualAccount> virtualAccounts(@RequestParam(required = false) VirtualAccountStatus status, @Valid Paging paging) {
        return payments.virtualAccounts(status, paging.request());
    }

    @GetMapping("/billers")
    @PreAuthorize("hasAuthority('params:read')")
    PageResult<Biller> billers(@Valid Paging paging) {
        return payments.billers(paging.request());
    }

    @GetMapping("/merchants")
    @PreAuthorize("hasAuthority('params:read')")
    PageResult<Merchant> merchants(@Valid Paging paging) {
        return payments.merchants(paging.request());
    }
}
