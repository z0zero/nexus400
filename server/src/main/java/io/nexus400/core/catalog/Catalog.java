package io.nexus400.core.catalog;

import io.nexus400.core.error.ErrorCatalog;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.ErrorDefinition;
import io.nexus400.core.money.Currency;
import java.math.BigDecimal;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Immutable view of the contract catalogue.
 *
 * <p>Methods named {@code find*} take untrusted codes and return an optional. The short accessors take codes the
 * engine itself uses, so an unknown code there is a programming error.
 */
public final class Catalog {

    private final CatalogDocuments documents;
    private final Map<String, Branch> branches;
    private final Map<String, Currency> currencies;
    private final Map<String, GlAccount> glAccounts;
    private final Map<String, Product> products;
    private final Map<String, Role> roles;
    private final Map<String, TxnCode> txnCodes;
    private final Map<String, OperationDefinition> operations;
    private final Map<String, OperationDefinition> operationsByPath;
    private final ErrorCatalog errors;

    Catalog(CatalogDocuments documents) {
        this.documents = documents;
        this.branches = index(documents.branches().branches(), Branch::code);
        this.currencies = index(documents.currencies().currencies(), Currency::code);
        this.glAccounts = index(documents.glAccounts().accounts(), GlAccount::code);
        this.products = index(documents.products().products(), Product::code);
        this.roles = index(documents.roles().roles(), Role::code);
        this.txnCodes = index(documents.txnCodes().txnCodes(), TxnCode::code);
        this.operations = index(documents.operations().operations(), OperationDefinition::code);
        this.operationsByPath = index(documents.operations().operations(), OperationDefinition::path);
        this.errors = new ErrorCatalog(documents.errors().errors());
    }

    public ZoneId timeZone() {
        return ZoneId.of(documents.branches().timeZone());
    }

    public BigDecimal maxCommandAmount() {
        return documents.currencies().maxCommandAmount();
    }

    public List<Branch> branches() {
        return documents.branches().branches();
    }

    public List<Currency> currencies() {
        return documents.currencies().currencies();
    }

    public List<GlAccount> glAccounts() {
        return documents.glAccounts().accounts();
    }

    public List<Product> products() {
        return documents.products().products();
    }

    public List<TxnCode> txnCodes() {
        return documents.txnCodes().txnCodes();
    }

    public List<OperationDefinition> operations() {
        return documents.operations().operations();
    }

    public List<ParameterDefinition> parameters() {
        return documents.parameters().parameters();
    }

    public HolidayCalendar calendar() {
        return documents.calendar();
    }

    public ErrorCatalog errors() {
        return errors;
    }

    public ErrorDefinition error(ErrorCode code) {
        return errors.definition(code);
    }

    public Optional<Branch> findBranch(String code) {
        return Optional.ofNullable(branches.get(code));
    }

    public Optional<Currency> findCurrency(String code) {
        return Optional.ofNullable(currencies.get(code));
    }

    public Optional<GlAccount> findGlAccount(String code) {
        return Optional.ofNullable(glAccounts.get(code));
    }

    public Optional<Product> findProduct(String code) {
        return Optional.ofNullable(products.get(code));
    }

    /** The operation behind the last part of a command URL. */
    public Optional<OperationDefinition> findOperationByPath(String path) {
        return Optional.ofNullable(operationsByPath.get(path));
    }

    public Branch branch(String code) {
        return required(branches, code);
    }

    public Currency currency(String code) {
        return required(currencies, code);
    }

    /** The only currency with tills, rails, bills and loans. */
    public Currency baseCurrency() {
        return currencies().stream().filter(Currency::base).findFirst().orElseThrow();
    }

    /** How lists with one entry per currency are ordered: the base currency first, then the others by code. */
    public Comparator<String> currencyOrder() {
        String base = baseCurrency().code();
        return Comparator.comparing((String code) -> !code.equals(base)).thenComparing(Comparator.naturalOrder());
    }

    public GlAccount glAccount(String code) {
        return required(glAccounts, code);
    }

    public Product product(String code) {
        return required(products, code);
    }

    public Role role(String code) {
        return required(roles, code);
    }

    public Optional<TxnCode> findTxnCode(String code) {
        return Optional.ofNullable(txnCodes.get(code));
    }

    public TxnCode txnCode(String code) {
        return required(txnCodes, code);
    }

    public OperationDefinition operation(String code) {
        return required(operations, code);
    }

    /** The largest amount the role may post or approve alone. A role without an entry has no authority. */
    public BigDecimal authority(Role role, String currency) {
        Map<String, BigDecimal> byRole = documents.limits().roleAuthority().getOrDefault(currency, Map.of());
        return byRole.getOrDefault(role.code(), BigDecimal.ZERO);
    }

    /** The largest till difference per owner and business date that the role may close without a second person. */
    public BigDecimal tillDifferenceAuthority(Role role) {
        return documents.limits().tillDifferenceAuthority().getOrDefault(role.code(), BigDecimal.ZERO);
    }

    /** Who may decide on a request for the operation, in the order of the catalogue. */
    public List<String> approverRoles(String operation) {
        return documents.operations().approverRoles().getOrDefault(operation, List.of());
    }

    /** The channel rule for an operation; an exact operation wins over the wildcard. */
    public Optional<ChannelLimit> channelLimit(String channel, String operation, String currency) {
        return limitRule(channel, operation, currency).or(() -> limitRule(channel, ChannelLimit.ANY_OPERATION, currency));
    }

    private Optional<ChannelLimit> limitRule(String channel, String operation, String currency) {
        return documents.limits().channelLimits().stream()
                .filter(rule -> rule.channel().equals(channel) && rule.operation().equals(operation)
                        && rule.currency().equals(currency))
                .findFirst();
    }

    public Rail rail(String code) {
        return documents.limits().rails().stream().filter(rail -> rail.code().equals(code)).findFirst()
                .orElseThrow(() -> new NoSuchElementException("Unknown rail " + code));
    }

    /** The configured fee, or zero when the currency has no tariff for it. */
    public BigDecimal fee(String code, String currency) {
        return documents.limits().fees().stream()
                .filter(fee -> fee.code().equals(code) && fee.currency().equals(currency))
                .map(CatalogDocuments.Fee::amount)
                .findFirst()
                .orElse(BigDecimal.ZERO);
    }

    private static <T> Map<String, T> index(List<T> entries, Function<T, String> key) {
        return entries.stream().collect(Collectors.toUnmodifiableMap(key, Function.identity()));
    }

    private static <T> T required(Map<String, T> entries, String code) {
        T entry = code == null ? null : entries.get(code);
        if (entry == null) {
            throw new NoSuchElementException("Unknown catalogue code " + code);
        }
        return entry;
    }
}
