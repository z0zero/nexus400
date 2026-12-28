# syntax=docker/dockerfile:1
# Build context is the repository root, because the contracts are packaged into the application.

FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /workspace
COPY contracts contracts
COPY server/pom.xml server/pom.xml
COPY server/src server/src
ARG NEXUS_COMMIT=unknown
RUN --mount=type=cache,target=/root/.m2 \
    mvn --batch-mode --no-transfer-progress -f server/pom.xml -Dmaven.test.skip=true -Dnexus.commit="$NEXUS_COMMIT" package \
    && java -Djarmode=tools -jar server/target/nexus400-server.jar extract --layers --launcher --destination /extracted

FROM eclipse-temurin:21-jre-alpine
RUN addgroup -S nexus && adduser -S -G nexus -H nexus
WORKDIR /application
COPY --from=build /extracted/dependencies/ ./
COPY --from=build /extracted/spring-boot-loader/ ./
COPY --from=build /extracted/snapshot-dependencies/ ./
COPY --from=build /extracted/application/ ./
USER nexus
EXPOSE 8080 8081
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s --start-interval=2s --retries=3 \
    CMD wget -q -O /dev/null http://127.0.0.1:8081/actuator/health/readiness || exit 1
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=70", "-XX:+ExitOnOutOfMemoryError", "org.springframework.boot.loader.launch.JarLauncher"]
