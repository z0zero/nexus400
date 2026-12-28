package io.nexus400.query.account;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.math.BigDecimal;

public record AccountDetail(@JsonUnwrapped AccountSummary account, String productName, String branchName, BigDecimal minBalance) {
}
