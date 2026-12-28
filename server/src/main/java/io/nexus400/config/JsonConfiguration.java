package io.nexus400.config;

import io.nexus400.core.catalog.Catalog;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import org.springframework.boot.jackson.autoconfigure.JsonMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.core.JsonGenerator;
import tools.jackson.databind.SerializationContext;
import tools.jackson.databind.module.SimpleModule;
import tools.jackson.databind.ser.std.StdSerializer;

/** The two wire conventions of the contract that apply to every response. */
@Configuration(proxyBeanMethods = false)
class JsonConfiguration {

    @Bean
    JsonMapperBuilderCustomizer contractConventions(Catalog catalog) {
        SimpleModule conventions = new SimpleModule("nexus400-contract")
                .addSerializer(new PlainDecimalSerializer())
                .addSerializer(new BankTimeSerializer(catalog.timeZone()));
        return builder -> builder.addModule(conventions);
    }

    /** Money and rates travel as decimal text, because JSON numbers lose digits in many clients. */
    private static final class PlainDecimalSerializer extends StdSerializer<BigDecimal> {
        PlainDecimalSerializer() {
            super(BigDecimal.class);
        }

        @Override
        public void serialize(BigDecimal value, JsonGenerator generator, SerializationContext context) {
            generator.writeString(value.toPlainString());
        }
    }

    /** The read views return bank local time without an offset; on the wire the offset is explicit. */
    private static final class BankTimeSerializer extends StdSerializer<LocalDateTime> {
        private final ZoneId bank;

        BankTimeSerializer(ZoneId bank) {
            super(LocalDateTime.class);
            this.bank = bank;
        }

        @Override
        public void serialize(LocalDateTime value, JsonGenerator generator, SerializationContext context) {
            generator.writeString(DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(value.atZone(bank)));
        }
    }
}
