package io.nexus400.core.command;

/**
 * The port between the REST API and a posting engine. The server holds exactly one implementation, chosen at startup.
 * An implementation reports its own failure and never delegates to another engine.
 */
public interface BankingEngine {

    CommandResult execute(CommandRequest request);

    EngineInfo info();
}
