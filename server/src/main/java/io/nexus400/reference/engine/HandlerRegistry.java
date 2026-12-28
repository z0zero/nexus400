package io.nexus400.reference.engine;

import io.nexus400.core.command.Operation;
import io.nexus400.core.error.ErrorCode;
import io.nexus400.core.error.NxException;
import java.util.EnumMap;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Finds the handler of an operation. Handlers are collected after all singletons exist, because the approval handler itself
 * needs the registry to execute the approved request.
 */
@Component
public class HandlerRegistry implements SmartInitializingSingleton {

    private final ObjectProvider<CommandHandler<?>> discovered;
    private final JsonMapper mapper;
    private final Map<Operation, CommandHandler<?>> handlers = new EnumMap<>(Operation.class);

    HandlerRegistry(ObjectProvider<CommandHandler<?>> discovered, JsonMapper mapper) {
        this.discovered = discovered;
        this.mapper = mapper;
    }

    @Override
    public void afterSingletonsInstantiated() {
        discovered.forEach(handler -> {
            CommandHandler<?> earlier = handlers.put(handler.operation(), handler);
            if (earlier != null) {
                throw new IllegalStateException("Two handlers for " + handler.operation() + ": " + earlier.getClass().getName()
                        + " and " + handler.getClass().getName());
            }
        });
    }

    public Set<Operation> operations() {
        return handlers.entrySet().stream().filter(handler -> handler.getValue().complete()).map(Map.Entry::getKey)
                .collect(Collectors.toUnmodifiableSet());
    }

    void validate(Operation operation, ObjectNode payload) {
        validate(handler(operation), payload);
    }

    private <P> void validate(CommandHandler<P> handler, ObjectNode payload) {
        handler.validate(mapper.treeToValue(payload, handler.payloadType()));
    }

    void admit(Operation operation) {
        handler(operation).admit();
    }

    public Prepared prepare(CommandContext context, ObjectNode payload) {
        return prepare(handler(context.operation()), context, payload);
    }

    private CommandHandler<?> handler(Operation operation) {
        CommandHandler<?> handler = handlers.get(operation);
        if (handler == null) {
            throw new NxException(ErrorCode.INTERNAL_ERROR, null, operation + " is not implemented by the reference engine.");
        }
        return handler;
    }

    private <P> Prepared prepare(CommandHandler<P> handler, CommandContext context, ObjectNode payload) {
        return handler.prepare(context, mapper.treeToValue(payload, handler.payloadType()));
    }
}
