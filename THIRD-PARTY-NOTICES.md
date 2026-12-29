# Third-party notices

Nexus400 is published under the [MIT License](LICENSE). It is built with software of others, which keeps its own licences. The
repository holds no copy of that software. The build downloads it, and the results of the build contain it:

- the web pages, in `web/dist` or in the image `nexus400/web:local`,
- the server, in `server/target/nexus400-server.jar` or in the image `nexus400/server:local`.

Whoever passes one of these on has to pass on the notices as well. The project itself publishes neither.

## Packages in the results

The two tables are written from `web/package-lock.json` and from the list that Maven gives for the server. Licences have their SPDX
names. "OR" is a choice of whoever uses the package.

```
mvn -f server/pom.xml org.codehaus.mojo:license-maven-plugin:2.7.1:add-third-party -Dlicense.excludedScopes=test,provided -Dlicense.thirdPartyFilename=SHIPPED.txt
node tools/docs/notices.mjs server/target/generated-sources/license/SHIPPED.txt
```

<!-- shipped: written by tools/docs/notices.mjs -->

### Web pages

| Package | Version | Licence |
| --- | --- | --- |
| `@fontsource-variable/red-hat-mono` | 6.0.0 | OFL-1.1 |
| `@fontsource-variable/red-hat-text` | 6.0.0 | OFL-1.1 |
| `react` | 19.3.1 | MIT |
| `react-dom` | 19.3.1 | MIT |
| `scheduler` | 0.28.0 | MIT |

### Server

| Group | Libraries | Version | Licence |
| --- | --- | --- | --- |
| `ch.qos.logback` | `logback-classic`, `logback-core` | 1.6.8 | EPL-2.0 OR LGPL-2.1-only |
| `com.fasterxml` | `classmate` | 1.8.0 | Apache-2.0 |
| `com.fasterxml.jackson.core` | `jackson-annotations` | 2.21 | Apache-2.0 |
| `com.nimbusds` | `nimbus-jose-jwt` | 10.9.1 | Apache-2.0 |
| `com.zaxxer` | `HikariCP` | 7.1.0 | Apache-2.0 |
| `commons-logging` | `commons-logging` | 1.4.0 | Apache-2.0 |
| `io.micrometer` | `micrometer-commons`, `micrometer-core`, `micrometer-jakarta9`, `micrometer-observation`, `micrometer-registry-prometheus` | 1.18.1 | Apache-2.0 |
| `io.prometheus` | `prometheus-metrics-config`, `prometheus-metrics-core`, `prometheus-metrics-exposition-formats`, `prometheus-metrics-exposition-textformats`, `prometheus-metrics-model`, `prometheus-metrics-tracer-common` | 1.10.0 | Apache-2.0 |
| `jakarta.annotation` | `jakarta.annotation-api` | 3.0.0 | EPL-2.0 OR GPL-2.0-with-classpath-exception |
| `jakarta.validation` | `jakarta.validation-api` | 3.1.1 | Apache-2.0 |
| `net.sf.jt400` | `jt400` | 21.0.7 | IPL-1.0 |
| `org.apache.logging.log4j` | `log4j-api`, `log4j-to-slf4j` | 2.26.1 | Apache-2.0 |
| `org.apache.tomcat.embed` | `tomcat-embed-core`, `tomcat-embed-el`, `tomcat-embed-websocket` | 11.0.30 | Apache-2.0 |
| `org.checkerframework` | `checker-qual` | 3.55.1 | MIT |
| `org.flywaydb` | `flyway-core`, `flyway-database-postgresql` | 12.11.0 | Apache-2.0 |
| `org.hdrhistogram` | `HdrHistogram` | 2.2.2 | BSD-2-Clause OR CC0-1.0 |
| `org.hibernate.validator` | `hibernate-validator` | 9.1.6.Final | Apache-2.0 |
| `org.jboss.logging` | `jboss-logging` | 3.6.3.Final | Apache-2.0 |
| `org.jspecify` | `jspecify` | 1.0.1 | Apache-2.0 |
| `org.postgresql` | `postgresql` | 42.7.15 | BSD-2-Clause |
| `org.slf4j` | `jul-to-slf4j`, `slf4j-api` | 2.0.20 | MIT |
| `org.springframework` | `spring-aop`, `spring-beans`, `spring-context`, `spring-core`, `spring-expression`, `spring-jdbc`, `spring-tx`, `spring-web`, `spring-webmvc` | 7.1.1 | Apache-2.0 |
| `org.springframework.boot` | `spring-boot`, `spring-boot-actuator`, `spring-boot-actuator-autoconfigure`, `spring-boot-autoconfigure`, `spring-boot-flyway`, `spring-boot-health`, `spring-boot-http-converter`, `spring-boot-jackson`, `spring-boot-jdbc`, `spring-boot-micrometer-metrics`, `spring-boot-micrometer-observation`, `spring-boot-persistence`, `spring-boot-security`, `spring-boot-security-oauth2-resource-server`, `spring-boot-servlet`, `spring-boot-sql`, `spring-boot-tomcat`, `spring-boot-transaction`, `spring-boot-validation`, `spring-boot-web-server`, `spring-boot-webmvc` | 4.2.1 | Apache-2.0 |
| `org.springframework.security` | `spring-security-config`, `spring-security-core`, `spring-security-crypto`, `spring-security-oauth2-core`, `spring-security-oauth2-jose`, `spring-security-oauth2-resource-server`, `spring-security-web` | 7.2.1 | Apache-2.0 |
| `org.yaml` | `snakeyaml` | 2.7 | Apache-2.0 |
| `tools.jackson.core` | `jackson-core`, `jackson-databind` | 3.1.9 | Apache-2.0 |

<!-- end of shipped -->

The build tools of the pages, Vite and Rolldown (both MIT), add a few lines of their own code for loading parts of the pages and
older modules.

## JTOpen

The server contains JTOpen 21, the open source version of the IBM Toolbox for Java, unchanged. It is the JDBC driver of the native
mode and is not used in reference mode.

- Licence: IBM Public License 1.0. Its text is in the file `license.html` inside the JAR and at
  [opensource.org](https://opensource.org/license/ibmpl-php).
- Source: [github.com/IBM/JTOpen](https://github.com/IBM/JTOpen), and as a source JAR beside the binary one on Maven Central, group
  `net.sf.jt400`, artifact `jt400`.
- The program is provided by its contributors without warranty, as the licence says. The authors of Nexus400 give none for it either.

## Fonts

Red Hat Text and Red Hat Mono, Copyright 2024 The Red Hat Project Authors, under the SIL Open Font License 1.1. The build puts the
font files into the pages unchanged. The text of the licence is delivered with them, from
[web/public/licenses](web/public/licenses/red-hat-fonts-OFL-1.1.txt).

## React

`react`, `react-dom` and `scheduler` are under the MIT License. The build delivers this text with the pages, in
`licenses/packages.txt` beside the licence of the fonts:

> Copyright (c) Meta Platforms, Inc. and affiliates.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the
> "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge,
> publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do
> so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
> MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
> FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
> WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Images of the sandbox

`compose.yaml` builds two images on this machine and runs a third one. Their base images hold an operating system and programs under
many licences, among them the GPL: `eclipse-temurin` and `nginx` below the two that are built, and `postgres`, which runs as it is. The
observability setup adds `prom/prometheus` and `grafana/grafana`. The terms are those of the publishers of each image.

## Tools

Packages that only build, test or check the project are in no result. `node tools/quality/licences.mjs` lists them by licence and
ends with an error when one names no licence or one that the project does not accept. It reads the lock files of `web`,
`tools/contracts` and `tools/quality/sourceorbit`, and the complete list of Maven when that is given.

## Documentation of IBM

`tools/rpgcheck/data/cl-commands.json` holds names, positions and allowed values of CL parameters. They were read from the public
documentation of IBM i 7.5. The texts of that documentation are not copied. IBM, IBM i, Db2 and RPG are named to describe what the
sources are written for. The project has no connection to IBM.
