package io.nexus400.api.fx;

import io.nexus400.api.web.Paging;
import io.nexus400.query.DateRange;
import io.nexus400.query.PageResult;
import io.nexus400.query.fx.FxRate;
import io.nexus400.query.fx.FxRateQueries;
import io.nexus400.query.fx.FxRateRecord;
import jakarta.validation.Valid;
import java.time.LocalDate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/fx/rates")
class FxRateController {

    private final FxRateQueries rates;

    FxRateController(FxRateQueries rates) {
        this.rates = rates;
    }

    @GetMapping
    @PreAuthorize("hasAuthority('params:read')")
    PageResult<FxRate> latest(@RequestParam(required = false) LocalDate date, @Valid Paging paging) {
        return rates.latest(date, paging.request());
    }

    @GetMapping("/history")
    @PreAuthorize("hasAuthority('params:read')")
    PageResult<FxRateRecord> history(@RequestParam(required = false) String currency, @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to, @Valid Paging paging) {
        return rates.history(currency, new DateRange(from, to), paging.request());
    }
}
