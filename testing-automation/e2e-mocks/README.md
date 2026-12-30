# e2e-mocks

Pruebas E2E rápidas, sin cluster ni ambientes compartidos: cada dependencia del servicio o de la app se simula a partir de su contrato OpenAPI, y todas las llamadas se validan contra ese contrato. Corre en el job `quality` del PR de backend-ms y de mobile cuando el repositorio tiene `e2e/e2e.yml`.

## Qué hace

| Paso | Backend (`java` · `nodejs` · `golang`) | Mobile (`android` · `ios` · `react-native`) |
|---|---|---|
| Dependencias | Prism por cada entrada de `dependencies`: responde a partir del contrato o, con `mock`, reenvía a un mock de Karate. En ambos casos valida pedido y respuesta | Igual |
| Servicio | Compila si hace falta y levanta el artefacto con las URLs de los mocks; espera el health | No aplica |
| Fuzz | Schemathesis genera pedidos a partir del contrato del propio servicio (`fuzz.contract`; por defecto `api/openapi.yml` o `api/openapi.json`, el primero que exista): falla con errores 5xx, códigos no documentados, respuestas fuera de esquema o datos válidos rechazados | No aplica |
| Escenarios | Karate de `e2e/features` contra el servicio (`baseUrl`) | Las pruebas e2e de la app (ver abajo) |
| Contratos | Falla si Prism registró alguna llamada o respuesta fuera de contrato | Igual |

El summary del job muestra:

- el resultado de cada fase;
- el entorno: el servicio con su perfil y cada dependencia simulada con su contrato;
- los casos con falla del fuzz de Schemathesis y de los escenarios Karate, con el error y el detalle plegado;
- las llamadas fuera de contrato que detectó Prism;
- si fallan las pruebas del repo, las últimas líneas de su log.

Si algo falla, los logs de cada proceso y los reportes se suben como artefacto.

## Niveles de adopción

1. **Solo el fuzz del contrato propio (backend).** `e2e/e2e.yml` con `fuzz: {}`. No hay que escribir pruebas. Ejemplo: `ms-products-tbd`.
2. **Dependencias simuladas por contrato.** Se agrega cada dependencia con su contrato; Prism responde datos de ejemplo válidos. Sin código de mock. Ejemplo: las apps `app-android`, `app-ios` y `app-react-native` contra el contrato de `ms-products`.
3. **Mocks con casos concretos.** Cuando hace falta un estado específico (sin stock, lento, 404), se agrega un `mock` de Karate. Prism sigue en medio y marca cualquier respuesta del mock que el contrato no permita. Ejemplo: `ms-orders-nodejs` con `ms-inventory`.
4. **Escenarios de negocio.** Features Karate en `e2e/features` (backend) o pruebas e2e de la app (mobile).

## e2e/e2e.yml

```yaml
service:
  build: npm run build
  start: node dist/server.js
  health: /health/readiness
  timeout-seconds: 120
  env:
    INVENTORY_TOKEN: e2e

dependencies:
  - name: inventory
    env: INVENTORY_URL
    contract:
      repo: cvch29/ms-inventory-golang
      ref: v1.0.0
      path: api/openapi.yml
    mock: e2e/mocks/inventory.feature

fuzz:
  enabled: true
  contract: api/openapi.yml
  max-examples: 25
  mode: positive
  seed: 42
  headers:
    X-Channel: e2e
  accepted-statuses: [409, 422]
  exclude-checks: [ignored_auth]
  exclude-paths: ["^/internal/"]

tests:
  karate: e2e/features
  command: npm run test:e2e
```

Todo es opcional; las claves desconocidas son un error, para que un error de tipeo no desactive algo sin avisar.

| Clave | Por defecto | Uso |
|---|---|---|
| `service.build` | `npm run build` si no hay `dist/` · `mvn -DskipTests package` (o `./mvnw`) si no hay jar ejecutable en `target/` · `go build -o .e2e/bin/app ./cmd/server` | Comando de compilación (solo backend) |
| `service.start` | `node dist/server.js` · `java -jar target/<jar>` (Spring Boot) o `java -jar target/quarkus-app/quarkus-run.jar` (Quarkus; si no, `target/*-runner.jar`) · `.e2e/bin/app` | Comando que levanta el servicio. El puerto llega en la variable del perfil: `PORT` (nodejs, golang), `SERVER_PORT` (Spring Boot, también como `MANAGEMENT_SERVER_PORT`) o `QUARKUS_HTTP_PORT` (Quarkus, con `QUARKUS_MANAGEMENT_ENABLED=false`) |
| `service.health` | La ruta de readiness del perfil del servicio: `/health/readiness` (nodejs, golang), `/actuator/health/readiness` (Spring Boot) o `/q/health/ready` (Quarkus), ajustada por `application.properties` o `.yml` | Debe responder 2xx antes de empezar |
| `service.env` | | Variables extra para el servicio |
| `dependencies[].name` / `env` | | Nombre de la dependencia y variable donde el servicio o las pruebas reciben su URL |
| `dependencies[].contract` | | Ruta local o `{ repo, ref, path }`. `ref` debe ser un tag `vX.Y.Z` o un SHA: el contrato contra el que se prueba no cambia sin un PR |
| `dependencies[].mock` | | Feature de Karate que hace de servidor. Sin `mock`, Prism genera respuestas válidas desde el contrato (modo dinámico con semilla fija, reproducible) |
| `fuzz.enabled` | `true` en backend | Schemathesis sobre el contrato propio |
| `fuzz.accepted-statuses` | | Códigos 4xx que son reglas de negocio (409 conflicto, 422 regla) y no deben contar como "rechazó datos válidos" |
| `fuzz.exclude-checks` | `[ignored_auth]` | La autenticación la validan APIM/Istio, no el servicio. Al definir la lista se reemplaza el valor por defecto |
| `fuzz.mode` | `positive` | `negative` o `all` agregan datos inválidos y exigen que el servicio los rechace con 4xx |
| `tests.karate` | `e2e/features` si existe | Escenarios Karate (backend). Reciben `baseUrl`; si la carpeta trae `karate-config.js`, se usa ese |
| `tests.command` | ver abajo | Comando de pruebas. En backend recibe `E2E_BASE_URL` |

### Perfil del servicio (backend)

Sin `service.*`, la action calcula el perfil del servicio con el mismo código que `shared/service-profile` (`lib/src/framework.ts`): reconoce Spring Boot o Quarkus en `pom.xml` o `build.gradle`, lee `src/main/resources/application.properties` o `.yml` y de ahí saca el jar, la variable del puerto y la ruta de health. El log lo muestra, por ejemplo *perfil: quarkus · health /bff-app/v1/health/ready · puerto QUARKUS_HTTP_PORT*. Lo que se defina en `service.*` gana sobre el perfil.

En E2E el health va siempre por el puerto del servicio: con Spring Boot se pasa el mismo puerto en `MANAGEMENT_SERVER_PORT` y con Quarkus se apaga la interfaz de management. Si `application.properties` separa el health en otro puerto, el perfil lo avisa, porque los probes del chart tampoco lo encontrarían en el puerto del servicio.

### Pruebas e2e de mobile

Las URLs de los mocks llegan como variables de entorno (`env` de cada dependencia). Las pruebas deben saltarse cuando la variable no existe, así siguen pasando en la corrida normal de pruebas unitarias.

| Stack | Comando por defecto | Dónde van las pruebas |
|---|---|---|
| android | `./gradlew` (o `gradle`) `:app:testDebugUnitTest --tests '*.e2e.*' --rerun` | Pruebas JVM en el paquete `<app>.e2e` (`Assume.assumeTrue(System.getenv(...) != null)`) |
| ios | `xcodebuild test ... -only-testing:<scheme>Tests/E2ETests` en el primer iPhone disponible | Clase `E2ETests` en el target de pruebas. Las variables llegan también con prefijo `TEST_RUNNER_`, como exige xcodebuild (`XCTSkip` si faltan) |
| react-native | `npx jest --ci --coverage=false e2e` | `__tests__/e2e/` (`describe.skip` si falta la variable) |

Estas pruebas ejercitan la capa de red de la app (cliente, serialización, manejo de errores) contra el contrato real del backend. No reemplazan las pruebas de UI en dispositivo (Kobiton / Firebase Test Lab).

## Correr en local

Con `platform-actions` clonado al lado del repositorio:

```bash
node ../platform-actions/testing-automation/e2e-mocks/dist/index.mjs --stack nodejs
```

Sin token, un contrato remoto se toma del repositorio clonado al lado (`../ms-inventory-golang/api/openapi.yml`) con un aviso; en CI se lee del tag con el token de la App. Las herramientas se instalan una vez en `.e2e/tools` (agregar `.e2e/` al `.gitignore`).

Requisitos según lo configurado: Node 24 (siempre), Java 17+ y Maven (mocks o escenarios Karate), Python 3.11+ (fuzz), y el toolchain del stack.

## Versiones fijadas

| Herramienta | Versión | Archivo |
|---|---|---|
| Prism CLI | 5.16.0 | `tools/prism/package-lock.json` |
| Karate | 1.5.2 | `tools/karate/pom.xml` |
| Schemathesis | 4.4.4 (con `hypothesis` 6.147.0) | `tools/schemathesis/requirements.txt`, con hashes |
