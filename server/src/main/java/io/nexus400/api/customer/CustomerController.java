package io.nexus400.api.customer;

import io.nexus400.api.web.Paging;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import io.nexus400.query.PageResult;
import io.nexus400.query.account.AccountQueries;
import io.nexus400.query.account.AccountSummary;
import io.nexus400.query.customer.CustomerDetail;
import io.nexus400.query.customer.CustomerFilter;
import io.nexus400.query.customer.CustomerQueries;
import io.nexus400.query.customer.CustomerSummary;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Customer files are open across branches, because a customer may visit any of them. */
@RestController
@RequestMapping("/api/v1/customers")
class CustomerController {

    private final CustomerQueries customers;
    private final AccountQueries accounts;

    CustomerController(CustomerQueries customers, AccountQueries accounts) {
        this.customers = customers;
        this.accounts = accounts;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('cif:read')")
    PageResult<CustomerSummary> search(@Valid CustomerFilter filter, @Valid Paging paging) {
        return customers.search(filter, paging.request());
    }

    @GetMapping("/{cifNo}")
    @PreAuthorize("hasAuthority('cif:read')")
    CustomerDetail customer(@PathVariable String cifNo) {
        return customers.find(cifNo).orElseThrow(CustomerController::notFound);
    }

    @GetMapping("/{cifNo}/accounts")
    @PreAuthorize("hasAuthority('account:read')")
    PageResult<AccountSummary> accounts(@PathVariable String cifNo, @Valid Paging paging) {
        return accounts.ofCustomer(cifNo, paging.request()).orElseThrow(CustomerController::notFound);
    }

    private static NxException notFound() {
        return new NxException(ErrorCode.CUSTOMER_NOT_FOUND);
    }
}
