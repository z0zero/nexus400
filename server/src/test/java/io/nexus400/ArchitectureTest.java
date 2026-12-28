package io.nexus400;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.methods;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.library.dependencies.SlicesRuleDefinition.slices;

import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.junit.AnalyzeClasses;
import com.tngtech.archunit.junit.ArchTest;
import com.tngtech.archunit.lang.ArchRule;
import io.nexus400.reference.ledger.JournalStore;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;

@AnalyzeClasses(packages = "io.nexus400", importOptions = ImportOption.DoNotIncludeTests.class)
class ArchitectureTest {

    @ArchTest
    static final ArchRule NATIVE_ENGINE_CANNOT_REACH_THE_REFERENCE_ENGINE = noClasses()
            .that().resideInAPackage("io.nexus400.nativeibmi..")
            .should().dependOnClassesThat().resideInAPackage("io.nexus400.reference..");

    @ArchTest
    static final ArchRule REFERENCE_ENGINE_CANNOT_REACH_THE_NATIVE_ENGINE = noClasses()
            .that().resideInAPackage("io.nexus400.reference..")
            .should().dependOnClassesThat().resideInAPackage("io.nexus400.nativeibmi..");

    @ArchTest
    static final ArchRule ONLY_THE_APPLICATION_CLASS_KNOWS_BOTH_ENGINES = noClasses()
            .that().resideOutsideOfPackages("io.nexus400.reference..", "io.nexus400.nativeibmi..")
            .and().areNotAssignableTo(Nexus400Application.class)
            .should().dependOnClassesThat().resideInAnyPackage("io.nexus400.reference..", "io.nexus400.nativeibmi..");

    @ArchTest
    static final ArchRule CORE_AND_RULES_ARE_PLAIN_JAVA = noClasses()
            .that().resideInAnyPackage("io.nexus400.core..", "io.nexus400.rules..")
            .should().dependOnClassesThat().resideInAnyPackage("org.springframework..", "java.sql..", "jakarta..");

    @ArchTest
    static final ArchRule ENGINES_DO_NOT_KNOW_THE_API = noClasses()
            .that().resideInAnyPackage("io.nexus400.core..", "io.nexus400.rules..", "io.nexus400.reference..", "io.nexus400.nativeibmi..",
                    "io.nexus400.query..", "io.nexus400.sandbox..", "io.nexus400.parity..")
            .should().dependOnClassesThat().resideInAPackage("io.nexus400.api..");

    @ArchTest
    static final ArchRule ONLY_THE_LEDGER_WRITES_JOURNALS = noClasses()
            .that().resideOutsideOfPackages("io.nexus400.reference.ledger..", "io.nexus400.reference.reversal..",
                    "io.nexus400.reference.rail..")
            .should().dependOnClassesThat().areAssignableTo(JournalStore.class);

    @ArchTest
    static final ArchRule NO_PACKAGE_CYCLES = slices().matching("io.nexus400.(**)").should().beFreeOfCycles();

    @ArchTest
    static final ArchRule EVERY_QUERY_NAMES_ITS_PERMISSION = methods()
            .that().areAnnotatedWith(GetMapping.class)
            .should().beAnnotatedWith(PreAuthorize.class);
}
