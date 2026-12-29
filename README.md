# platform-actions

Actions organizadas **por dominio**, una responsabilidad por action: **composite** cuando orquestan herramientas (build, escáneres, Terraform, kubectl) y **JavaScript (TypeScript)** cuando la lógica es de API de GitHub (ver [Actions JavaScript](#actions-javascript)). Se consumen con tag inmutable:

```yaml
uses: cvch29/platform-actions/<dominio>/<action>@main
uses: cvch29/platform-actions/domains/<dominio>/<stack>/<action>@main
```

```
platform-actions/
├── lib/                            @platform-actions/lib: código común de las actions JavaScript (src/*.ts)
│   └── github-api.sh               cliente de la API (curl + jq) solo para scripts inline de workflows; sin GitHub CLI
├── scripts/build.mjs               empaquetado de una action JavaScript (esbuild → <action>/dist/index.mjs); workspace pnpm en la raíz
├── shared/                         base común (OIDC, AKS, registro, caché, config y secretos, change detection, actor, build-task)
├── quality/                        gobierno de PR/commits, gate del PR, Sonar, lint de CI
├── security/                       SAST, SCA, secretos, IaC, imagen, supply chain, DAST, SAST móvil, config de Hadolint
├── testing-automation/             Karate, k6, Appium en Kobiton, E2E con mocks
├── chaos-engineering/              Litmus
├── iac/                            Terraform y Terragrunt: plan/apply, validación, políticas y costo
├── delivery/                       imagen, contrato Helm, GitOps, despliegue y freeze
├── release/                        versión, corte de rama, tags rc/final, Release, readiness y cherry-pick
├── change-management/              cambios en Ivanti (apertura, aprobación, cierre) y tickets de Jira
├── observability/                  eventos de deploy en Dynatrace y métricas DORA
├── platform-engineering/           herramientas de la plataforma: build/publicación de las actions JavaScript, Port
├── self-service/                   autoservicio (platform-selfservice): equipos unidad/equipo, repos, acceso, AKS, Functions
└── domains/
    ├── backend-ms/                 microservicios en AKS (contenedor) · build: setup · build sin pruebas · dist (dev/qa/prod) · test: setup · pruebas · Sonar · reporte (PR)
    │   ├── java/                   setup · build-test · dist
    │   ├── nodejs/                 setup · build-test · dist
    │   └── golang/                 setup · build-test · dist
    ├── backend-fun/                Azure Functions
    │   ├── python/                 setup · build-test · package
    │   └── azure-functions/        deploy · slot-swap · function-key
    ├── backend-api/                contrato y publicación: openapi-lint · breaking-changes · apim-api · apim-publish
    ├── library/build/              librerías maven · gradle · npm: verify (pruebas + Sonar) · package (empaqueta en stage-dir)
    ├── library/publish/            sube el paquete de stage-dir (maven · gradle · npm · android · ios) a GitHub Packages o Nexus
    └── mobile/                     android · ios · react-native, cada una en config/ · package/ · distribute/
        ├── android/
        │   ├── config/             setup (usa sdk-setup) · sdk-setup · dexguard-setup
        │   ├── package/            test · build-test · build-release · app-size · store-compliance · firebase-test-lab · library-package
        │   └── distribute/         firebase-distribute · kobiton-upload · google-play · crashlytics-symbols · dynatrace-symbols
        ├── ios/
        │   ├── config/             setup (usa xcode-select) · xcode-select · p12-validate · keychain-import · profile-install · profile-validate
        │   │                       xcode-build-settings · xcode-project-settings · app-config · ixguard-install · ixguard-toolchain
        │   ├── package/            test · build-test · build-release (configuration Release o Chaos) · xcode-archive · xcode-export
        │   │                       ixguard-obfuscate · app-size · store-compliance · firebase-test-lab · library-package
        │   └── distribute/         firebase-distribute · kobiton-upload · app-store · testflight-build-check · crashlytics-symbols
        │                           dynatrace-symbols · library-distribute
        └── react-native/
            ├── config/             setup
            └── package/            test · build-test (el binario lo hacen android/ios tras expo prebuild)
```

Cada stack implementa el mismo contrato, así los workflows de plataforma solo eligen el stack:

| Paso | Java | Node.js | Go | Python (Functions) | Android | iOS | React Native |
|---|---|---|---|---|---|---|---|
| `setup` | Temurin + Maven | Node + npm | Go | Python + pip | JDK + SDK + Gradle | Xcode + XcodeGen + Pods | Node + `expo prebuild` |
| `build-test` (`run-tests: false` = solo compilar) | `mvn verify` + JaCoCo | `npm ci` + audit signatures + lint + jest + build | gofmt + vet + `-race` + cobertura + govulncheck | ruff + pytest-cov + pip-audit | lint + unit + JaCoCo + assembleDebug | xcodebuild test + xccov→Sonar | tsc + eslint + jest + expo-doctor |
| artefacto (`dist` deja el runtime en `target/extracted` o `.dist` y expone `dist-artifact-*`; el workflow lo sube como `app-dist`) | `dist`: jar ejecutable (Spring Boot, uber-jar) o `quarkus-app` | `dist`: `dist/` + deps prod | `dist`: binario estático | `package`: zip Run-From-Package | `build-release`: AAB/APK firmados | `build-release`: IPA firmado | android/ios `build-release` |

**Caché de dependencias** (input `cache` de cada `setup`; misma regla en todos los stacks):

| Ejecución | Modo |
|---|---|
| `workflow-dev` (push o manual) en `main` | `write`: lee y escribe |
| PR, `workflow-pr` nocturno o manual, `release/**`, `hotfix/**` | `read`: solo lee |
| `workflow-prod` y cualquier ejecución sobre un tag | `none`: compila desde cero |

`read` es el valor por defecto. Android usa `setup-gradle`; Maven y las librerías Gradle, `setup-java`; npm, Go y pip, `shared/dependency-cache`. GitHub solo deja leer cachés de la propia rama, de la rama por defecto y de la rama base del PR.

## Catálogo

| Dominio | Action | Qué hace |
|---|---|---|
| **shared** | `github-api` | Deja `lib/github-api.sh` disponible para los scripts inline de un workflow (exporta `GITHUB_API_SH`). **No se usa GitHub CLI (`gh`)**: REST / GraphQL con el token del paso (`GH_TOKEN`), con `--paginate`, `--jq`, `-f`/`-F` y `release` (view, finals, download, create). Las actions no lo usan: la lógica de API va en actions JavaScript |
| | `actor-validate` | Ejecutor del pipeline: permiso en el repo; manual/prod/rollback → equipos de la unidad dueña (`<unidad>-dev/-dev-lt/-qa`), operación o plataforma; bots de confianza (nunca en prod/rollback) |
| | `repo-properties` | Lee las custom properties del repo (unidad, equipo, dominio, stack y las demás) agrupadas en Ownership, Componente, Calidad y Otras, las publica en el summary y las expone como outputs; falla si no puede leerlas |
| | `build-task` | Permite o rechaza el task que envía la app, en el PR y en el build, según `allowlist.yml` (mantenida por DevSecOps): `stacks.<stack>.default` (`pr` y `build`) y `tasks[]` con `task` y `environments` (`pr \| desarrollo \| calidad \| produccion`) obligatorios, `unidades` y `repos` opcionales (sin ellos vale para todos). La unidad sale de la custom property; coincidencia exacta. En `produccion` exige el task registrado en el Release del rc (`certified-tag`, `certified-file`). `src/lint.ts` revisa la lista en las pruebas del PR |
| | `dependency-cache` | Caché de npm, Go o pip en modo `read`, `write` (solo en `main`) o `none`; en un tag siempre `none`. La usan los `setup` de cada stack |
| | `changed-files` | Clasifica los cambios (app / CI / docs) para correr solo lo que aplica |
| | `azure-login` / `aks-connect` | Login a Azure con OIDC (por defecto, sin secreto) o service principal con client secret (`auth-type`) / credenciales AKS + kubelogin. Con `identities` (variable `AZURE_GH_IDENTITIES`) elige la identidad por unidad + equipo + dominio + environment de los claims del token y entrega el Key Vault de la unidad |
| | `notify-teams` | Tarjeta adaptativa en un canal de Microsoft Teams (webhook de Workflows): estado, hechos, enlaces (incluye el del run) y menciones; sin webhook no hace nada |
| | `load-vars` · `load-secrets` · `load-secrets-kv` | Variables y secretos de las apps desde YAML versionado en `platform-workflows` (`env-vars/`, `secrets-hv/`, `secrets-kv/`): variables no secretas por ambiente · secretos de HashiCorp Vault (AppRole) · secretos de Azure Key Vault (OIDC de `azure-login`, Key Vault por ambiente con `keyvault.names`). Exportan al resto del job; `output.type: file` escribe archivos (keystore, plist) |
| | `platform-config` | Composite que carga las variables de una app por capas (`env-vars/<tipo>.yml` → `<tipo>-<unidad>-<stack>.yml` → `apps/<app>.yml`, gana la más específica; unidad y stack de las custom properties) con `load-vars`. La usan los builds de mobile, microservicios y Functions |
| | `platform-secrets-hv` | Composite que carga los secretos de una app desde HashiCorp Vault por capas (`secrets-hv/<tipo>.yml` → `<tipo>-<unidad>-<stack>.yml` → `apps/<app>.yml`, gana la más específica; unidad y stack de las custom properties). Cada capa puede declarar su `vault.path` y cada secreto su `path`: `secrets-hv-plan` agrupa por path y `load-secrets` lee cada uno (máximo 6). Solo recibe los inputs de Vault |
| | `secrets-hv-plan` | Resuelve las capas de `secrets-hv` por path de Vault (heredado entre capas o `path` por secreto), deja solo los secretos ganadores y genera un archivo por path para `load-secrets` |
| | `platform-azure-login` | Login a Azure de los pipelines de apps según `secrets-provider` (variable `SECRETS_PROVIDER`): `hv` → service principal con `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET` / `AZURE_TENANT_ID` / `AZURE_SUBSCRIPTION_ID` de HashiCorp Vault (los lee con `platform-secrets-hv` si el job no los cargó antes); `kv` / `none` → OIDC con `azure-login` |
| | `platform-secrets-kv` | Composite que carga los secretos de una app desde Azure Key Vault por capas (`secrets-kv/<tipo>.yml` → `<tipo>-<unidad>-<stack>.yml` → `apps/<app>.yml`, gana la más específica; cada capa puede tener su Key Vault y cada secreto su `keyvault`; máximo 6 Key Vaults) con `azure-login` (OIDC) y `load-secrets-kv`. Solo recibe los inputs de Azure; con `identities` usa la identidad y el Key Vault de la unidad |
| | `artifact-registry` | Registro de artefactos corporativo para todo el job: Nexus, JFrog Artifactory o Azure Artifacts. Inputs: `provider`, `url`, `repository` y `technology` (`maven` \| `gradle` \| `npm` \| `pip` \| `go` \| `spm`, varias o `auto`); credenciales por entorno (`ARTIFACT_USERNAME` / `ARTIFACT_PASSWORD`). Con `GITHUB_PACKAGES_TOKEN` en el entorno (PAT classic con `read:packages`), los paquetes internos se descargan directo de GitHub Packages del owner: Maven con el repositorio `github` excluido del mirror (`*,!github`), Gradle con el repositorio `githubPackages` y npm con el scope `@<owner>`. Maven (`~/.m2/settings.xml` con mirror y perfil activo con repositories y pluginRepositories, sin tocar el `pom.xml`), Gradle (init script), npm (`~/.npmrc`), pip, Go y Swift Package Manager (`registries.json` + `~/.netrc`, solo JFrog; los builds de Xcode agregan `-packageDependencySCMToRegistryTransformation` cuando está configurado). Un módulo por ecosistema en `src/ecosystems/`. Con `technology: auto` detecta los ecosistemas por los archivos del repo. Con `enforce` (por defecto) el repo no decide de dónde salen los artefactos: borra `settings.xml` del repo y los `-s` de `.mvn/maven.config`, quita `repositories`, `pluginRepositories`, `distributionManagement` y `alt*DeploymentRepository` de los `pom.xml`, el registry y las credenciales de `.npmrc` / `.yarnrc` / `.yarnrc.yml`, `pip.conf` y los `--index-url` de los requirements, `registries.json` / `mirrors.json` de SwiftPM, y en Gradle redirige al registro todo repositorio Maven declarado; cada cambio queda como warning en el archivo |
| **quality** | `pr-governance` | Título `tipo(scope): asunto [TICKET]`, flujo de ramas TBD, CHANGELOG, plantilla (la de la organización, en el repo `.github`), tamaño |
| | `commit-lint` | Conventional Commits con commitlint empaquetado (`@commitlint/config-conventional`; JavaScript, sin instalar nada), sin merge commits, commits firmados; resumen por commit. Reglas únicas de plataforma en `commitlint.yml` de la action (un `.commitlintrc` del repo se ignora con aviso) |
| | `sonar-scan` | SonarQube + Quality Gate con el scanner de cada build: `maven` (Java), `gradle` (Android / Kotlin) o `cli` (Node, Go, Python, iOS, React Native). Dos análisis según el evento: **PR** (`pull_request`: `pullrequest.key/branch/base`) y **rama** (`push`, `workflow_dispatch` o `schedule` nocturno: `branch.name`). **Antes del análisis** prepara el proyecto en SonarQube: lo crea si no existe (rama principal = `main-branch` o la rama por defecto del repo), renombra su rama principal si tiene otro nombre y no existe esa rama, y le asigna el Quality Gate que indica la custom property del repo `sonar_quality_gate` (input `quality-gate-property`; sin valor, mantiene el actual). El token necesita Create Projects y Administer Quality Gates (o Administer en el proyecto), y See Source Code para que `sonar-report` muestre el código y las líneas sin cubrir. Siempre `projectName`, `projectVersion` = `<versión>-<run>` (input o CHANGELOG / pom / gradle.properties / package.json) y `sourceEncoding`. El repo **no necesita el plugin**: maven lo invoca por coordenadas con la versión fijada en la action (`maven-plugin-version`) y gradle lo inyecta con un init script (`gradle-plugin-version`) si el build no aplica `org.sonarqube`. **Visibilidad para el desarrollador:** descubre los reportes JaCoCo y Android Lint de todos los módulos (sin rutas a mano) y los pasa con ruta absoluta, porque Sonar resuelve las relativas desde cada módulo, excluye de cobertura lo indicado en `coverage-exclusions`, en ramas distintas de la principal fija `newCode.referenceBranch`, y publica la cobertura interactiva (artifact `jacoco-coverage-report`) y el resultado de Sonar —Quality Gate y sus condiciones, métricas, issues y hotspots— en el resumen del job, como anotaciones en el diff del PR y en el artifact `sonar-report`. El Quality Gate corta el job al final, con los reportes ya publicados |
| | `code-lint` | Linters por tecnología en el PR, con binarios fijados por versión y SHA-256: Hadolint (Dockerfile), Checkstyle (java), golangci-lint (golang), SwiftLint (ios), `npm run lint` (npm). Hadolint usa la configuración de plataforma de `security/hadolint-config` (un `.hadolint.yaml` del repo se ignora con un aviso); los demás, la del repo si existe (`checkstyle.xml`, `.golangci.yml`, `.swiftlint.yml`) |
| | `workflow-lint` | Nombres de workflows, configuración de plataforma (sin plantilla de PR propia y `renovate.json` solo con `extends` de `renovate-preset`; los repos de `config-exempt-repos`, por defecto `platform-*`, `renovate-config` y `.github`, quedan fuera), yamllint, actionlint, zizmor, pinning por SHA y solo actions oficiales (`official-owners`) |
| | `tflint` · `terraform-docs` | Terraform: TFLint con el ruleset de Azure · README de cada módulo al día |
| | `test-report` | JUnit (Surefire, Gradle, jest-junit, pytest…) + cobertura de líneas (JaCoCo, Cobertura, lcov, perfil de Go) en el resumen, anotaciones de las fallidas y umbrales opcionales (`fail-on-failure`, `min-coverage`) |
| | `flaky-tests` | Pruebas intermitentes a partir del historial (artifacts `test-results-*` que deja `test-report`): pasan y fallan sobre el mismo commit, o alternan en la rama |
| | `pr-gate` | Gate final del pipeline de PR (`PR / PR gate`): aprueba o bloquea según el resultado de cada job y deja un resumen con contexto del PR, estado, duración y enlace por job, pasos que fallaron o avisaron, motivo de los jobs omitidos, Quality Gate de SonarQube con enlace al análisis y tablas de condiciones y métricas, más el enlace al artifact `sonar-report` (outputs `sonar-quality-gate` / `sonar-dashboard-url` / `sonar-summary` de quality; si faltan, arma el enlace con `sonar-host-url` y `sonar-project-key`) y qué revisar. Publica el mismo resumen como comentario del PR, que se actualiza en cada run (`comment`). Lee los jobs del run con `actions: read` (sin él, solo el resultado por job) y comenta con `pull-requests: write` |
| **security** | `codeql-scan` · `sca-scan` · `secrets-scan` | GHAS CodeQL · Trivy fs (excepciones de plataforma por repo en `security/sca-scan/exceptions/<repo>.trivyignore`, con vencimiento `exp:`; el `.trivyignore` del repo se ignora con aviso) · gitleaks (CLI fijado por versión + SHA256; commits del PR o historial completo) |
| | `codeql-config/<dominio>/<tecnología>/{pr,analysis}.yml` | Archivos de análisis CodeQL por dominio (`backend-ms`, `backend-fun`, `mobile`, `library`) y tecnología: `pr` (`security-extended`, en `pull_request`) y `analysis` (`security-and-quality`, en `push` / manual / nocturno), con `paths-ignore` por tecnología (`build`, `.gradle`, `node_modules`, `Pods`, `target`, `vendor`…). `codeql-scan` (input `config`) y `codeql-stack` (input `domain`) eligen el perfil por evento |
| | `iac-scan` · `container-scan` · `sbom-sign` | Hadolint (configuración de `security/hadolint-config`) + Trivy config · Trivy image · SBOM SPDX + Cosign keyless |
| | `checkov-scan` | Checkov sobre código Terraform o sobre un plan (`plan-directory`); excepciones con motivo en `.checkov.yaml` |
| | `dast-zap` | OWASP ZAP sobre QA: `baseline` o API scan con el OpenAPI del servicio; falla con hallazgos bloqueantes. Reglas únicas de plataforma en `rules.tsv` de la action (un `.zap/` del repo se ignora con un aviso; las excepciones las agrega DevSecOps) |
| | `dast-fortify-sc` | Fortify ScanCentral DAST vía SSC con fcli: inicia con los scan settings del servicio y espera a que complete. fcli con la action oficial `fortify/github-action/setup` |
| | `dast-fortify-fod` | Fortify on Demand DAST Automated (asíncrono) para el release ya configurado en FoD |
| | `mobile-sast` | mobsfscan → SARIF (Android/iOS/RN), con semgrep en el `PATH` para que corran las reglas de código. Falla con WARNING/ERROR o si el análisis no se completó; respeta el `.mobsf` del repo. El resumen del job lista cada regla con archivo, línea (con enlace) y descripción, y las anotaciones se ubican en el diff del PR. Android: lee `targetSdk` de Gradle y, si todos los valores son >= 29, omite `android_task_hijacking1/2` (mobsfscan solo lo busca en el AndroidManifest y asume 26) |
| | `image-verify` | Antes de promover / desplegar: firma Cosign keyless de un workflow de `platform-workflows` (main o tag) + attestation SPDX (mismo control que Kyverno, adelantado) |
| | `artifact-attest` | Provenance SLSA (`actions/attest-build-provenance`) de archivos (AAB, IPA, JAR…) o de una imagen por digest. La usan `backend-fun-build` (zip), `mobile-*-package` (AAB/APK/IPA) y `library-publish` (JAR, AAR, tarball npm, XCFramework) con la variable `ARTIFACT_ATTESTATION = true`. El job necesita `id-token: write` y `attestations: write` |
| | `artifact-verify` | Antes de desplegar: busca por sha256 la provenance de cada archivo en la API de GitHub (sin GitHub CLI) y valida con Cosign firma e identidad (workflow de `platform-workflows` en main o tag). Cubre Sigstore public-good (repos públicos); un bundle de la instancia de GitHub (repos privados con GHEC) falla con aviso. Necesita `attestations: read` |
| | `scorecard` | OpenSSF Scorecard → SARIF en Code scanning (categoría `scorecard`) + resumen |
| | `license-check` | Licencias prohibidas (GPL, AGPL, SSPL…) en todas las dependencias, con Trivy; `report` o `block`; excepciones en `.license-exceptions` |
| | `sbom-monitor` | CVE nuevos en imágenes ya desplegadas, desde la SBOM atestada (Cosign + Trivy). Lo que no se puede analizar se informa, no se da por limpio |
| | `hadolint-config` | Configuración de Hadolint de plataforma para `code-lint` e `iac-scan`: `hadolint.yaml` de la action (umbral `warning` y registries de confianza) más las reglas de `exceptions/<repo>.txt`, aprobadas por PR a platform-actions. Escribe `.platform-hadolint.yaml` en el workspace; un `.hadolint.yaml` del repo se ignora con un aviso |
| **testing-automation** | `e2e-mocks` | E2E rápidas en el PR según `e2e/e2e.yaml`: dependencias simuladas con Prism desde su contrato (y mock Karate opcional), fuzz del contrato propio con Schemathesis, escenarios Karate o pruebas e2e de la app. Backend y mobile. Ver `testing-automation/e2e-mocks/README.md` |
| | `karate-tests` | `@smoke` / `@regression` por port-forward o URL (llave de Function por entorno) |
| | `k6-performance` | `TestRun` de k6-operator (Service interno o URL) |
| | `kobiton-appium` | Corre WebdriverIO en dispositivos reales sobre `kobiton-app` (o sube `app-path` con `distribute/kobiton`). Con `qa-email` / `qa-password` (secretos) la suite recibe `QA_EMAIL` / `QA_PASSWORD` para las pruebas que necesitan sesión |
| | `contract-publish` | Pact: publica en el Pact Broker los pactos del PR (versión = commit probado) con la imagen oficial `pact-cli` |
| | `contract-deploy` | Pact: `can-i-deploy` (antes de prod) o `record-deployment` (después); la versión vX.Y.Z se resuelve al commit del PR que la originó |
| **chaos-engineering** | `litmus-experiment` | Renderiza la plantilla `ChaosEngine` y exige verdict `Pass` |
| | `mobile-experiment` | Resuelve el experimento con el Policy Engine de `platform-chaos-engineering` y lo corre en Kobiton con la suite `chaos`: blackbox con comandos de dispositivo, whitebox con política firmada para el Chaos SDK (`kobiton-app-chaos` + `sdk-key`). Exige verdict `Pass`; `Skipped` si no aplica a la plataforma o falta el build de testing |
| **iac** | `terraform` | Root module con state en Azure Storage (Entra ID, sin llaves): init (`-lockfile=readonly`) → validate → plan (resumen en el job) → apply/destroy del mismo plan · `command: output` devuelve los outputs del state. Opcional: varios `var-file`, módulos privados (`modules-token`) y `expected-plan-hash` (aplica solo si el plan es el revisado) |
| | `terragrunt` · `terragrunt-validate` · `terragrunt-setup` | Plan / apply de una unidad de Terragrunt (mismo resumen y `plan-hash` que `terraform`; `module-dir` para las siguientes) · formato + validate de todas las unidades sin credenciales · instalación |
| | `terraform-cost-comment` | Un comentario en el PR con el costo mensual de todos los planes (Infracost) |
| | `terraform-validate` | fmt + validate + `terraform test` de cada módulo o stack de una carpeta, sin credenciales |
| | `terraform-policy` · `terraform-cost` | Sobre el `tfplan` de `terraform` (command `plan`): políticas Rego con Conftest (binario verificado por SHA256; deny falla, warn anota; `*_test.rego` se verifican antes) · costo mensual y diferencia con Infracost (`max-monthly-increase` opcional) |
| **delivery** | `container-build` | Imagen solo runtime con el binario ya construido en el runner |
| | `gitops-promote` · `gitops-history` · `deploy-verify` | GitOps deploy/rollback (con `deploy-mode` fija `deployer` en `app.yaml`: `helm` o `gitops`) · versión destino de rollback · Argo CD + Rollout o Deployment Healthy |
| | `helm-deploy` | Despliegue con `helm upgrade` desde el pipeline para servicios con `deployer: helm` en su `app.yaml` (sin Argo CD): mismos values que el ApplicationSet, namespace etiquetado, toma la propiedad de recursos de Argo CD y vuelve a la revisión anterior si falla |
| | `helm-validate` | `values.schema.json` + render por ambiente (`environments`; `values.yaml` → `values-<env>.yaml` obligatorio → GitOps) + Kyverno CLI (políticas CEL; Deny bloquea, Audit avisa) |
| | `gitops-diff` | En un PR de `platform-gitops-aks`: render Helm (chart desde un checkout de `platform-charts`) de cada `envs/<env>/<servicio>` afectado en base y head (chart en `chartRevision` + values del servicio en `sourceRevision` + values GitOps) y diff en un comentario fijo (Secrets redactados) |
| | `deploy-freeze-check` | Congelamiento de prod (variable de organización `DEPLOY_FREEZE`): corta el pipeline con una ventana vigente sin excepción para el repo (un JSON inválido también) |
| | `deploy-freeze-window` | Administra las ventanas de `DEPLOY_FREEZE`: `enable` / `except` / `disable` |
| **release** | `version-resolve` | Versión desde CHANGELOG: `dev` (vX.Y.Z-dev.N), `rc`, `final` |
| | `build-number` | Build number móvil secuencial: último tag `build/N` + 1 (apps ya publicadas: crear una vez `build/<último publicado>`); qa, prod y feat iOS/React Native (TestFlight) reservan el número creando el tag y borran los `build/N` anteriores (queda solo el último) |
| | `release-cut` | Corta la rama desde la base correcta: `release/X.Y.Z` desde `main`; hotfix `release/X.Y.Z` desde la versión publicada. Versión por commits; PR `chore(release)` con el CHANGELOG |
| | `release-tag` | Tag rc / final vía API + GitHub Release, idempotente (con assets para Functions/móvil, `copy-rc-assets`, final como `prerelease`) |
| | `release-publish` | Publica el Release final (pre-release → Latest) tras verificar prod |
| | `tbd-cherry-pick` | TBD: lleva un fix fusionado en `main` a `release/X.Y.Z`: commit directo si no hay conflictos (`on-clean: push`), PR `hotfix/<X.Y.Z>-pr-<N>` en borrador si los hay (commit firmado por la API, CHANGELOG bajo `## [X.Y.Z]`) |
| | `release-readiness` | prod: versión certificada `vX.Y.Z` (tag + Release pre-release creados por la App en el sign-off de QA), rc de origen, integrada en la rama; publicada = se niega (usar rollback) |
| **change-management** | `ivanti-change-open` | Ivanti Neurons for ITSM (OData + REST API key): abre el cambio con las evidencias del pipeline; campos configurables por tenant con `fields-json` |
| | `ivanti-change-approval` | Espera la aprobación del cambio (CAB): rechazo o plazo vencido = no se despliega |
| | `ivanti-change-close` | Cierra el cambio con el resultado del deploy (éxito / fallo / cancelado) y su estado |
| | `jira-sync` | Tickets de Jira de un cambio (claves explícitas, texto o commits entre dos refs; `from-ref: latest-release` = desde lo que está en prod): comentario, fixVersion (la crea; `release-version` la marca liberada) y transición. Una subtarea se resuelve a su historia padre (comentario, fixVersion y transición van al padre, una vez). `validate` exige que cada ticket exista, no esté cerrado y no sea épica (falla el paso). Jira Cloud (email + API token, API v3) o Data Center (PAT, API v2); los errores avisan sin cortar el pipeline |
| **observability** | `dynatrace-deployment` | Evento `CUSTOM_DEPLOYMENT` (Events API v2) sobre las entidades del servicio; con `verify-minutes` revisa los problemas que Davis abrió desde el despliegue (`fail-on-problems` para cortar) |
| | `dora-metrics` | Frecuencia (deployments exitosos en prod), lead time, tasa de fallos y recuperación por repo, y despliegues exitosos, fallidos y rollbacks por ambiente desde la API de Deployments; lead time, fallos y recuperación salen de los runs de `workflow-prod.yml` y `workflow-rollback.yml` |
| **platform-engineering** | `port-report` | UPSERT en Port sin bloquear |
| | `js-actions-build` · `js-actions-publish` | Compila las actions JavaScript del workspace pnpm (lockfile congelado, formato, typecheck, tests, esbuild) y devuelve los `dist/` cambiados · los commitea firmados por la App y publica tag `vX.Y.Z` + Release |
| **self-service** | `authorize` | El actor debe estar en el equipo que exige la operación (`<unidad>-dev`, operación en prod, o plataforma para lo administrativo); delega en Port si el dispatcher es de confianza |
| | `ownership-resolve` · `service-resolve` | Unidad/equipo (custom properties/topics del repo) y los equipos por rol de la unidad (`<unidad>-dev`, `-dev-lt`, `-qa`) · namespace y Rollout desde `platform-gitops-aks/envs` |
| | `fleet-base-image-patch` | Rama de parche por repo desde la versión en prod con el digest nuevo de la imagen base (sin checkout, commit firmado por la App); agrega al equipo de plataforma como reviewer de `release-approval` y `prod-approval` (`platform-reviewers-team`); reporte de flota por estado |
| | `github-org-custom-properties` | Esquema de custom properties de la organización (unidad, equipo, dominio, stack): plan + aplicación idempotente sin quitar valores |
| | `github-identity-request` | Alta o baja de la identidad de Azure de una combinación unidad + equipo + dominio: valida contra `platform-infrastructure/catalog` y abre un PR con `environments/<ambiente>/tribus/registro.json` |
| | `github-identity-publish` | Publica el client ID y el Key Vault de cada identidad de un ambiente en la variable de organización `AZURE_GH_IDENTITIES` |
| | `github-oidc-subject` | Plantilla del subject OIDC (`repository_owner_id`, `repo_property_unidad`, `repo_property_equipo`, `repo_property_dominio`, `environment`) en los repos de una combinación; `dry-run` por defecto |
| | `github-repo-create` · `github-repo-protect` · `github-repo-environments` | Repo (golden path) con propiedad, permisos, seguridad y CODEOWNERS (`adopt: true` regulariza un repo existente sin dueño) · rulesets (revisión de CODEOWNERS obligatoria y aprobaciones por equipo con `required-reviewers`; antes exige un CODEOWNERS sin errores, con dueño por defecto y `/.github/` a cargo de `platform-reviewers-team`) + environments de TBD · solo environments dev/qa/release/prod (reviewers del equipo, más plataforma con `platform-reviewers-team`, y deployment refs; la usa `github-repo-protect`) |
| | `github-repo-archive` · `github-repo-access` | Archivado con confirmación, topic `decommissioned` y sin despliegues GitOps vigentes (`gitops-repository`) · acceso de otro equipo (`pull`…`maintain`, nunca admin; rechaza los equipos protegidos). Ambos por la API de GitHub, con `dry-run` |
| | `github-team` | Equipo por rol de una unidad (`<unidad>-dev`, `-dev-lt`, `-qa`; visible, sin padre) y alta/baja de miembros de la organización con rol member, por la API de GitHub (sin Terraform). Solo DevSecOps |
| | `github-workflow-dispatch` | Ejecuta el workflow de un repo (`workflow_dispatch`) validando antes el trigger, los inputs declarados, los obligatorios y los valores `choice`/`boolean`; opcionalmente espera la conclusión |
| | `jira-config` | Jira Cloud como código desde una carpeta del repo: estados, workflows (API en lote, validados antes de aplicar), esquemas de tipos de issue y de workflows, reglas de Automation y alta de proyectos; `plan` / `apply` idempotente / `create-project`, nunca borra |
| | `github-package-download` | Última versión final (`X.Y.Z`) de un package de GitHub Packages (maven, npm o container) con `SHA256SUMS` |
| | `aks-cluster-report` | Reporte de solo lectura de un AKS por secciones (`cluster` solo ARM · `nodes` · `pods` · `network`), una lectura por recurso |
| | `aks-restart-workload` · `aks-diagnostics` | Reinicio de Rollout/Deployment (`kind: auto` detecta cuál) esperando Healthy · diagnóstico de solo lectura |
| | `functionapp-restart` | Reinicio de Function App / slot + estado Running + health |
| | `credentials-expiry` | Vencimientos de certificados (PEM/DER/P12), perfiles `.mobileprovision`, tokens de SonarQube y Dynatrace y fechas declaradas (`nombre=YYYY-MM-DD`); output `report` para Teams |
| | `platform-config-register` | PR en `platform-workflows` con `env-vars/apps/<repo>.yml`, `secrets-hv/apps/<repo>.yml` y `secrets-kv/apps/<repo>.yml` vacíos de un repo nuevo o adoptado (solo `backend-ms`, `backend-fun`, `mobile`); omite los que existen y no duplica el PR |
| | `gitops-service-register` | Alta de un servicio en `platform-gitops-aks` (PR con `app.yaml` y `values.yaml` por ambiente y namespace en el AppProject) |
| | `gitops-namespace-quota` | Cuota del namespace de un servicio en un ambiente (PR) |
| | `gitops-preview` | Ambientes efímeros por PR (commit): `create`, `destroy` o `cleanup` (PR cerrados o vencidos) |
| | `github-repo-integrations` | Variables de integración de un repo desde una lista permitida (sin URLs ni variables que relajen controles) |
| | `github-security-alerts` · `github-access-review` | Alertas de GHAS por equipo con SLA · revisión de accesos para auditoría (CSV) |
| | `github-user-offboard` | Baja de una persona: inventario y retiro de sus equipos, accesos directos y, opcional, la organización |
| **domains/backend-api** | `openapi-lint` · `breaking-changes` · `apim-api` · `apim-publish` | Spectral (ruleset propio) · oasdiff contra la base · `apim-api` (familia `workflow-backend-api-*`): `validate` revisa `api.yml`, el contrato y las políticas sin tocar Azure, `publish` crea una revisión con contrato, políticas y productos, la marca como actual y limpia las viejas (idempotente; rollback reutiliza la revisión), `smoke` llama sin credenciales a los GET sin parámetros de ruta del gateway (falla con 404 o 5xx; con suscripción espera 401) · `apim-publish`: import directo + política base (microservicios y Functions) |
| **domains/backend-fun/azure-functions** | `deploy` · `slot-swap` · `function-key` | config-zip + `APP_VERSION` + health · swap staging→prod verificando versión · llave enmascarada para pruebas |
| **domains/backend-ms/db-migration** | — | Flyway (`validate` / `info` / `migrate`) o Liquibase (`validate` / `status` / `update`) con las imágenes oficiales fijadas por digest; credenciales solo por variables de entorno del contenedor |
| **domains/library/build** | — | `mode: verify` (build + pruebas + Sonar con el scanner del stack) · `mode: package` (fija la versión y empaqueta sin pruebas en `stage-dir`: repositorio Maven local o tarball npm; no publica) |
| **domains/library/publish** | — | Sube tal cual el paquete de `stage-dir`: maven · gradle · android por HTTP PUT (sin `maven-metadata`, lo regenera el registro) a GitHub Packages o Nexus según `target`; npm con `npm publish` del tarball; ios sube el XCFramework al raw hosted y llama a `ios/distribute/library-distribute`. Idempotente |
| **domains/mobile/android/package/test** · **ios/package/test** · **react-native/package/test** | — | Verificación en un solo paso: setup + lint/pruebas/cobertura (Gradle · xcodebuild · scripts npm) + Sonar + reporte de pruebas. Cada plataforma recibe solo sus inputs (ios: `scheme`, `sources`, `tests`). En react-native, si el script de pruebas es jest, también envía a Sonar el reporte de ejecución de pruebas (`__tests__/`) |
| **domains/mobile/android/package/library-package** · **ios/package/library-package** | — | Librerías móviles empaquetadas sin publicar: android publica las `MavenPublication` (AAR) con `-Pversion` en un repositorio Maven local; ios compila el XCFramework (iphoneos + simulador) y deja el zip y `ios-library.env` (módulo e iOS mínimo). Los sube `library/publish` |
| **domains/mobile/ios/distribute/library-distribute** | — | iOS binario: podspec en el repo de Specs de CocoaPods y, con https, `Package.swift` con `binaryTarget` + tag en el repo SPM; commits firmados por la App. Una versión publicada no se reemplaza |
| **domains/mobile/android/distribute/crashlytics-symbols** · **domains/mobile/ios/distribute/crashlytics-symbols** | — | Símbolos a Firebase Crashlytics: android `mapping.txt` con firebase-tools (`crashlytics:mappingfile:upload --resource-file` con el mapping file id compilado en la app) + `.so` nativas (`crashlytics:symbols:upload`), WIF de GCP · ios dSYM con `upload-symbols` del SDK (CocoaPods o SPM). Cada plataforma recibe solo sus inputs |
| **domains/mobile/android/package/firebase-test-lab** · **ios/package/firebase-test-lab** | — | Pruebas en Firebase Test Lab con gcloud (WIF): android `robo` (sin escribir pruebas) o `instrumentation`, ios XCTest; resultado por dispositivo en el resumen, falla si alguna prueba falla |
| **domains/mobile/android/package/app-size** · **ios/package/app-size** | — | Tamaño de APK / AAB o de la IPA (también sin comprimir) en el resumen y presupuesto opcional (`max-mb`, `max-growth-percent` sobre `baseline-bytes`) |
| **domains/mobile/android/package/store-compliance** · **ios/package/store-compliance** | — | Antes de las tiendas: android `bundletool validate` + `targetSdkVersion` mínimo + permisos sensibles que exigen declaración en Play Console · ios `PrivacyInfo.xcprivacy` (app y frameworks) + vigencia del perfil embebido. Por defecto solo anota |
| **domains/mobile/android/distribute/dynatrace-symbols** · **domains/mobile/ios/distribute/dynatrace-symbols** | — | Símbolos a Dynatrace por versión: android `mapping.txt` por API (`PUT /api/config/v1/symfiles/…`), ios dSYM con DTXDssClient (macOS, sha256 verificado). Cada plataforma recibe solo sus inputs |
| **domains/mobile/android/distribute/firebase-distribute** · **ios/distribute/firebase-distribute** · **android/distribute/kobiton-upload** · **ios/distribute/kobiton-upload** | — | Firebase App Distribution (WIF) · App Repository de Kobiton (`uploadUrl` → S3 → `POST /apps`; outputs `app`, `version-id`, `app-id`) |
| **domains/mobile/android/distribute/google-play** · **ios/distribute/app-store** | — | fastlane supply (upload/promote/halt) · fastlane + Spaceship (TestFlight/submit/pause) |
| **domains/mobile/android/config/dexguard-setup** | — | DexGuard: distribución por HTTPS con sha256 obligatorio (`DEXGUARD_HOME`) o credenciales del plugin Gradle de Guardsquare y llave SSH con `known_hosts` explícito; retira credenciales al final. La licencia la lee DexGuard de `DEXGUARD_LICENSE` |
| **domains/mobile/ios/config/p12-validate** · **keychain-import** · **profile-install** · **profile-validate** | — | Firma: valida el .p12 (vigencia, identidad, team) · keychain temporal con password aleatorio que se borra al final · instala perfiles por UUID (también para Xcode 16+) · valida perfil contra fingerprint, bundle id, tipo y vencimiento |
| **domains/mobile/ios/config/xcode-build-settings** · **xcode-project-settings** · **app-config** · **xcode-archive** · **xcode-export** | — | Build granular (modelo NCD): lee build settings del target de aplicación · escribe build settings con la gem xcodeproj · placeholders, versión y build number · archive con DerivedData aislado y toolchain opcional · export con sha256 de la IPA |
| **domains/mobile/ios/config/ixguard-install** · **ixguard-toolchain** · **ixguard-obfuscate** · **testflight-build-check** | — | iXGuard: instala el .pkg verificando sha256 · post-action de archive idempotente + `TOOLCHAINS` · protege el .xcarchive · App Store Connect: falla si el build number ya existe para la versión |

## Convenciones

- Actions de terceros **solo oficiales** (GitHub o el fabricante de la herramienta: `actions`, `github`, `azure`, `docker`, `hashicorp`, `google-github-actions`, `aquasecurity`, `SonarSource`, `gradle`, `anchore`, `sigstore`, `port-labs`, `zaproxy`, `pnpm`, `ruby`, `hadolint`, `oasdiff`, `fortify`), fijadas por SHA de 40 caracteres con la versión en comentario; internas por tag inmutable. Si no hay una oficial, se crea una action propia (p. ej. `ios/config/xcode-select`, `android/config/sdk-setup`, `commit-lint`). `ci-lint.yml` y `workflow-lint` lo verifican.
- Cada input con `description` y `required`; el primer step valida formato/rango (los `action.yml` no soportan `type`).
- Datos controlables por usuarios solo vía `env:`; nunca se escribe en `GITHUB_ENV`/`GITHUB_PATH` (se usan outputs de step), salvo rutas de herramientas validadas que los pasos siguientes necesitan como entorno (`shared/github-api`, `android/config/sdk-setup`).
- `ci-lint.yml` exige la estructura `<dominio>/<action>/action.yml`, inputs documentados y usados, y pinning; y para las actions JavaScript, formato + typecheck + tests + build (pnpm).
- `domains/` agrupa las actions específicas de un tipo de componente; el resto de dominios son transversales a todos los stacks.
- Ninguna action sube artifacts: las que generan reportes o binarios exponen los outputs `<tipo>-artifact-name` y `<tipo>-artifact-path` (`reports`, `test-results`, `sonar-report`, `jacoco-report`, `dist`), y el workflow que las llama sube con `actions/upload-artifact` en su propio step, con `if: ${{ !cancelled() && steps.<id>.outputs.<tipo>-artifact-path != '' }}`, la retención y `if-no-files-found`. Así el artifact queda visible en el workflow y no se pierde dentro de la action. Las actions que agrupan a otras (`backend-ms/test`, `library/build`, `mobile/*/package/test`) reenvían esos outputs.
- SemVer: mover o renombrar una action = MAJOR (v2 → v3 al crear `domains/` y mover `setup-java-maven`, `maven-verify` y `java-app-dist`).

## Actions JavaScript

Las actions con lógica de API de GitHub (releases, PRs, rulesets, environments, propiedad, autorización, parches de flota) son **JavaScript escritas en TypeScript**: `runs: using: node24` con `main: dist/index.mjs`. Son un **workspace pnpm**: cada una es un paquete con su propio `package.json`.

```
platform-actions/
├── package.json · pnpm-workspace.yaml · pnpm-lock.yaml   workspace (pnpm), catálogo de versiones y herramientas (tsc, vitest, esbuild, prettier)
├── tsconfig.base.json · .prettierrc.json                 configuración común (cada paquete la extiende)
├── scripts/build.mjs                                     empaqueta el paquete actual: src/main.ts → dist/index.mjs (esbuild)
├── lib/                                                  @platform-actions/lib: código común
│   ├── src/*.ts                                          inputs · github (Octokit + reintentos) · releases · pulls · commits · environments · ownership · changelog · semver · git
│   └── test/*.test.ts
└── <dominio>/<action>/                                   @platform-actions/<action>
    ├── action.yml                                        contrato (inputs / outputs), runs: node24
    ├── package.json · tsconfig.json                      dependencias propias (catalog: / workspace:*) y scripts build · typecheck · test
    ├── src/main.ts                                       entrada: lee inputs → llama a lib/ → outputs y resumen; termina en run(main)
    ├── src/<tema>.ts                                     lógica pura (sin I/O) cuando la hay
    ├── test/*.test.ts                                    vitest de la lógica pura
    └── dist/index.mjs                                    bundle generado (lo commitea js-actions-release)
```

```
quality/               commit-lint · pr-gate
shared/                actor-validate · repo-properties · secrets-hv-plan · build-task
release/               release-tag · build-number · release-publish · release-cut · tbd-cherry-pick · release-readiness
delivery/              gitops-history
platform-engineering/  js-actions-publish
self-service/          authorize · ownership-resolve · service-resolve · github-repo-create · github-repo-protect
                       github-repo-environments · github-repo-diagnose · github-org-custom-properties
                       github-identity-request · github-identity-publish · github-oidc-subject
                       github-workflow-dispatch · github-package-download · fleet-base-image-patch · github-team
                       github-repo-archive · github-repo-access · jira-config · platform-config-register
```

- **Dependencias**: cada `package.json` declara solo lo que importa (`@actions/core`, `@actions/github`, `@actions/exec`, `yaml`) con `catalog:` (versión exacta, una sola vez en `pnpm-workspace.yaml`) y `@platform-actions/lib` con `workspace:*`. Las herramientas de desarrollo están en el `package.json` raíz.
- **Orden del código**: comentario de cabecera (qué hace la action) → imports agrupados y ordenados (Node, terceros, `@platform-actions/lib`, locales; lo hace prettier) → tipos y helpers → `async function main()` → `run(main)`. Formato con prettier (`.prettierrc.json`).
- **Desarrollo** (Node 24 y pnpm; la versión de pnpm sale de `packageManager`):

  ```bash
  pnpm install
  pnpm check                                        # formato + typecheck + tests + build de todo el workspace
  pnpm --filter @platform-actions/authorize test    # un solo paquete (o `pnpm test` dentro de su carpeta)
  pnpm format                                       # aplica prettier
  ```

  Nueva action: carpeta `<dominio>/<action>/` con `action.yml` (`using: node24`, `main: dist/index.mjs`), `package.json` (`@platform-actions/<action>`, scripts `build: node ../../scripts/build.mjs`, `typecheck: tsc --noEmit`, `test: vitest run`), `tsconfig.json` (`extends: ../../tsconfig.base.json`) y `src/main.ts`.
- **`dist/` lo publica la automatización** ([`js-actions-release.yml`](.github/workflows/js-actions-release.yml)): al fusionar en `main` cambios en `src/`, `lib/`, dependencias o el build, la action [`js-actions-build`](platform-engineering/js-actions-build/action.yml) instala con el lockfile congelado, verifica y recompila, y [`js-actions-publish`](platform-engineering/js-actions-publish/action.yml) commitea los `dist/` que cambiaron (commit firmado por la GitHub App, fast-forward sobre el commit compilado) y publica la **versión del repositorio**: tag `vX.Y.Z` + Release Latest con las actions recompiladas y los commits. La versión sale de los commits convencionales desde el último tag (`feat` = minor, `!`/`BREAKING CHANGE` = major, resto = patch); el primer Release usa `version` del `package.json` raíz. En el PR, `ci-lint.yml` verifica formato, typecheck, tests y que compile; no hace falta commitear `dist/`.
  - Requiere que la App de plataforma (`PLATFORM_APP_CLIENT_ID` / `PLATFORM_APP_PRIVATE_KEY`) pueda saltar el ruleset de `main` y de los tags `v*`.
  - Entre la fusión y el commit de `dist/` (un par de minutos) `@main` ejecuta el bundle anterior; para fijar una versión, usar el tag `vX.Y.Z`.
- **Composite o JavaScript**: composite si el trabajo es correr herramientas (build, escáneres, Terraform, kubectl, Helm); JavaScript si es lógica sobre la API de GitHub o transformar datos (JSON, YAML, CHANGELOG). Las `tf-github-*` son composites (Terraform) y delegan el armado de variables en `tf-github-vars`.
