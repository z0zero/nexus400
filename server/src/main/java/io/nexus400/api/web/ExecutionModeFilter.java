package io.nexus400.api.web;

import io.nexus400.core.command.ExecutionMode;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Names the engine behind every answer. A command result has the mode in its body, a query and an error have not. Runs before
 * security, so that a refusal carries it too.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class ExecutionModeFilter extends OncePerRequestFilter {

    public static final String HEADER = "X-Nexus-Execution-Mode";

    private final String mode;

    ExecutionModeFilter(@Value("${nexus.engine}") ExecutionMode mode) {
        this.mode = mode.name();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        response.setHeader(HEADER, mode);
        chain.doFilter(request, response);
    }
}
