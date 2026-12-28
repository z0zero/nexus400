package io.nexus400.core.command;

/**
 * The port between the REST API and a posting engine. The server holds exactly one implementation, chosen at startup.
 * An implementation reports its own failure and never delegates to another engine.
 */
public interface BankingEngine {

    CommandResult execute(CommandRequest request);

    /** Answers at once, also while the database or the IBM i is away. */
    EngineInfo info();

    /** May ask the database or the IBM i. */
    EngineAvailability availability();
}
