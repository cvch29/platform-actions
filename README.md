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
├── self-service/                   autoservicio (platform-selfservice): equipos por vertical, repos, acceso, AKS, Functions
└── domains/
    ├── backend-ms/                 microservicios en AKS (contenedor) · build: setup · build sin pruebas · dist (dev/qa/prod) · test: setup · pruebas · Sonar · reporte (PR)
    │   ├── appservice/             deploy · slot-swap (Azure App Service)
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
| artefacto (`dist` deja el runtime en `target/extracted` o `.dist` y expone `dist-artifact-*`; el workflow lo sube como `app-build`) | `dist`: jar ejecutable (Spring Boot, uber-jar) o `quarkus-app` | `dist`: `dist/` + deps prod | `dist`: binario estático | `package`: zip Run-From-Package | `build-release`: AAB/APK firmados | `build-release`: IPA firmado | android/ios `build-release` |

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
| **shared** | `github-api` | Deja el cliente de la API de GitHub de plataforma (REST / GraphQL con curl + jq, sin `gh`) para los scripts inline de un workflow |
| | `actor-validate` | Ejecutor del pipeline: permiso en el repo; manual/prod/rollback → equipos de la vertical dueña (`<vertical>-dev/-dev-lt/-qa`), operación o plataforma; bots de confianza (nunca en prod/rollback) |
| | `repo-properties` | Lee las custom properties del repositorio (`cp_vertical`, `cp_squad` o `cp_team`, `cp_technology`), deriva el dominio del prefijo del nombre, las muestra en el resumen y las expone como outputs |
| | `service-profile` | Detecta el framework del servicio desde el repo (`pom.xml`, `build.gradle`, `package.json`, `go.mod`): Spring Boot, Quarkus (también con parent corporativo), Node.js o Go. Lee `src/main/resources/application.properties`, `.yaml` o `.yml` y aplica las reglas de rutas de cada framework (Quarkus: `quarkus.http.root-path`, `non-application-root-path`, `smallrye-health.root-path` y `smallrye-openapi.path`, con rutas absolutas o relativas; Spring: `server.servlet.context-path`, `management.endpoints.web.base-path` y `springdoc.api-docs.path`). Outputs `framework`, `readiness-path`, `liveness-path`, `openapi-path`, `port-env`, `openapi-file` y `config`; avisa si una ruta usa una variable o si el actuator va en otro puerto. La tabla vive en `lib/src/framework.ts` |
| | `build-task` | Permite o rechaza el task de build de una app según la allowlist de DevSecOps (stack, ambiente, vertical y repo) |
| | `dependency-cache` | Caché de npm, Go o pip en modo `read`, `write` (solo en `main`) o `none`; en un tag siempre `none`. La usan los `setup` de cada stack |
| | `changed-files` | Clasifica los cambios (app / CI / docs) para correr solo lo que aplica |
| | `azure-login` / `aks-connect` | Login a Azure con OIDC o service principal; con `identities` (`AZURE_GH_IDENTITIES`) elige la identidad por la clave `<vertical>/<squad o team>/<technology>/<env>` de los claims del token · credenciales de AKS con kubelogin |
| | `hashicorp-vault-login` | Login AppRole en HashiCorp Vault con hasta 2 reintentos ante errores de red, 429 o 5xx: devuelve el token como output enmascarado (no como variable de entorno) y, si no logra autenticarse, falla explicando el motivo (DNS, conexión, timeout, TLS, AppRole rechazado). Lo usa `load-secrets-hv`, que revoca el token al terminar |
| | `notify-teams` | Tarjeta adaptativa en un canal de Microsoft Teams (webhook de Workflows): estado, hechos, enlaces (incluye el del run) y menciones; sin webhook no hace nada |
| | `load-vars` · `load-secrets-hv` · `load-secrets-kv` | Variables y secretos de las apps desde YAML versionado en `platform-workflows`: variables por ambiente · HashiCorp Vault (AppRole) · Azure Key Vault (OIDC). Exportan al resto del job |
| | `platform-config` | Carga las variables de una app desde `env-vars/` por capas (tipo → archivo de `CONFIG_FILE_ENV` → app; gana la más específica) |
| | `platform-secrets-hv` | Carga los secretos de una app desde HashiCorp Vault con las rutas de `secrets-hv/` por capas (tipo → archivo de `CONFIG_FILE_SECRETS` → app); los exporta enmascarados |
| | `platform-azure-login` | Login a Azure de las apps según `SECRETS_PROVIDER`: `hv` = service principal que `platform-secrets-hv` dejó antes en el entorno del job (la acción no hace checkout ni lee Vault); `kv` / `none` = OIDC |
| | `platform-secrets-kv` | Carga los secretos de una app desde Azure Key Vault con las referencias de `secrets-kv/` por capas (tipo → archivo de `CONFIG_FILE_SECRETS` → app); los exporta enmascarados |
| | `clean-dependency-config` | Step previo a `setup-artifact-registry`, con cualquier provider: borra lo que la plataforma dejó en el home del runner en una corrida anterior (`~/.m2/settings.xml`, `~/.npmrc`, init scripts y credenciales de Gradle) y quita del repo los repositorios propios: `<repositories>`, `<pluginRepositories>` y `<distributionManagement>` del `pom.xml`, settings de Maven, `.mvn/maven.config`, registries de `.npmrc` y `.yarnrc`, índices de pip, registries de SwiftPM. Cada archivo corregido deja un warning y una fila en el summary. `repo-files: false` limpia solo el home |
| | `setup-artifact-registry` | Registro de artefactos corporativo (Nexus, JFrog o Azure Artifacts) o registries públicos (`provider: none`) para Maven, Gradle, npm, pip, Go y SwiftPM. Con `enforce` (por defecto), Gradle redirige al registro los repositorios que declare el proyecto |
| | `setup-github-packages` | Agrega GitHub Packages del owner (Maven, Gradle y npm) después de `setup-artifact-registry`. Input `token` (`GH_PACKAGES_TOKEN`; vacío = no hace nada) |
| **quality** | `pr-governance` | Título `tipo(scope): asunto [TICKET]`, flujo de ramas TBD, CHANGELOG, plantilla (la de la organización, en el repo `.github`), tamaño |
| | `commit-lint` | Valida los commits del PR: Conventional Commits, sin merge commits y firmados. Reglas de plataforma (`commitlint.yml` de la action) |
| | `sonar-scan` | SonarQube para cualquier stack (maven, gradle o cli) esperando el Quality Gate: análisis de PR o de rama según el evento; publica métricas, issues y cobertura en el job. `quality-gate-mode: report` (release) no falla por el Quality Gate: lo deja en el output `quality-gate` para el sign-off de QA |
| | `code-lint` | Linters por tecnología con versión fija: Hadolint (config de plataforma), Checkstyle, golangci-lint, SwiftLint y `npm run lint` |
| | `workflow-lint` | Linters de `.github/`: nombres de workflows, configuración de plataforma, yamllint, actionlint, zizmor y pinning por SHA de actions oficiales |
| | `tflint` · `terraform-docs` | Terraform: TFLint con el ruleset de Azure · README de cada módulo al día |
| | `test-report` | Resumen de pruebas (JUnit) y cobertura en el job, con anotaciones de las fallidas y umbrales opcionales |
| | `flaky-tests` | Pruebas intermitentes a partir del historial (artifacts `test-results-*` que deja `test-report`): pasan y fallan sobre el mismo commit, o alternan en la rama |
| | `pr-gate` | Gate final del PR: aprueba o bloquea según el resultado de cada job y publica el resumen (con el Quality Gate de Sonar) como comentario del PR |
| **security** | `codeql-scan` · `sca-scan` · `secrets-scan` | GHAS CodeQL (fuera de PR, output `high-alerts`: alertas abiertas high/critical de la ref) · Trivy fs con excepciones de plataforma por repo (output `findings`: MEDIUM o superiores que no bloquearon) · gitleaks (commits del PR o historial completo) |
| | `codeql-config/<dominio>/<tecnología>/{pr,analysis}.yml` | Perfiles CodeQL por dominio y tecnología: `pr` (`security-extended`) y `analysis` (`security-and-quality`), con `paths-ignore` por tecnología |
| | `iac-scan` · `container-scan` · `sbom-sign` | Hadolint (configuración de `security/hadolint-config`) + Trivy config · Trivy image · SBOM SPDX + Cosign keyless |
| | `checkov-scan` | Checkov sobre código Terraform o sobre un plan (`plan-directory`); excepciones con motivo en `.checkov.yaml` |
| | `dast-zap` | DAST con OWASP ZAP (baseline o API scan) sobre una URL https o un port-forward local (`http://127.0.0.1:<puerto>`, solo API scan); falla con hallazgos bloqueantes según las reglas de plataforma. API scan: usa el OpenAPI publicado en `openapi-path` (`/v3/api-docs` por defecto; los workflows pasan el del perfil del servicio; vacío = solo archivo) y, si el servicio no lo publica, `openapi-file` del repo (vacío = `api/openapi.yml` o `.json`) contra la URL del servicio. API scan: el escaneo activo dura como máximo `max-minutes` (20 por defecto; ZAP corta y entrega el reporte con lo encontrado), con `threads` conexiones simultáneas (2 por defecto, 1-10), 15 s por request, un mensaje de avance por minuto con el HTTP del objetivo (warning si deja de responder) y el contenedor se detiene a los `max-minutes` + 15 |
| | `dast-fortify-sc` | Fortify ScanCentral DAST. Sin `collection`: fcli inicia con los scan settings del servicio y espera a que complete (fcli con la action oficial `fortify/github-action/setup`). Con `collection`: escaneo guiado por la colección de Postman con la API de ScanCentral DAST (`scdast-url`), autenticado con el CIToken de SSC: carga el `ScanSettings.xml` base (marcadores `URLBASE` y `SERVERPORT`) y la colección, crea los settings, inicia, espera, publica en SSC y falla si el escaneo no generó requests |
| | `dast-fortify-fod` | Fortify on Demand DAST Automated (asíncrono) para el release ya configurado en FoD |
| | `mobile-sast` | SAST móvil con mobsfscan (OWASP MASVS) para Android, iOS y React Native; publica SARIF en Code Scanning |
| | `image-verify` | Antes de promover / desplegar: firma Cosign keyless de un workflow de `platform-workflows` (main o tag) + attestation SPDX (mismo control que Kyverno, adelantado) |
| | `artifact-attest` | Provenance SLSA firmada (Sigstore) de archivos o de una imagen. Requiere `id-token: write` y `attestations: write` |
| | `artifact-verify` | Verifica que cada archivo tenga provenance SLSA firmada por un workflow de la plataforma. Requiere `attestations: read` |
| | `scorecard` | OpenSSF Scorecard → SARIF en Code scanning (categoría `scorecard`) + resumen |
| | `license-check` | Licencias prohibidas (GPL, AGPL, SSPL…) en todas las dependencias, con Trivy; `report` o `block`; excepciones en `.license-exceptions` |
| | `sbom-monitor` | CVE nuevos en imágenes ya desplegadas, desde la SBOM atestada (Cosign + Trivy). Lo que no se puede analizar se informa, no se da por limpio |
| | `hadolint-config` | Escribe la configuración de Hadolint de plataforma más las excepciones aprobadas del repo; un `.hadolint.yaml` del repo se ignora |
| **testing-automation** | `e2e-mocks` | Pruebas E2E con dependencias simuladas por Prism desde sus contratos OpenAPI (`e2e/e2e.yml`), para backend y mobile. En backend levanta el servicio según el perfil del servicio (Spring Boot, Quarkus, Node.js o Go: jar, variable del puerto y health) |
| | `karate-tests` | `@smoke` / `@regression` por port-forward o URL (llave de Function por entorno). `test-suite` admite varias carpetas separadas por coma; en prod solo `@smoke`; suma una suite común según las custom properties y las rutas de los probes del workload (`common-suite: auto`; inputs `readiness-path` y `liveness-path`, outputs de `deploy-checks`): `common/<dominio>-<technology>-quarkus` si el readiness es `/q/...`, `common/<dominio>-<technology>` (Spring Boot, `/actuator/...`) o la genérica `common/<dominio>`; las rutas llegan a Karate como `-DreadinessPath` y `-DlivenessPath`; falla si el port-forward no abre en 60 s o si no se ejecuta ningún escenario; resumen de escenarios en el summary |
| | `newman-tests` | Smoke con la colección de Postman del equipo (Newman 6.2.3) por port-forward o URL. Pone `baseUrl`, `environment`, `serviceName` y, en Functions, `functionKey`; en prod solo permite GET y HEAD; rechaza archivos de environment o globals de Postman y valores de auth escritos en la colección; `timeout-request` (10000 ms) y `max-minutes` (5); reportes JUnit y JSON, con las fallas en el summary |
| | `k6-performance` | `TestRun` de k6-operator (Service interno o URL) |
| | `kobiton-appium` | Pruebas E2E móviles con Appium en dispositivos reales de Kobiton, sobre una versión ya subida o el APK / IPA indicado |
| **chaos-engineering** | `litmus-experiment` | Renderiza la plantilla `ChaosEngine` y exige verdict `Pass`. El checkout de `platform-chaos-engineering` lo hace el workflow antes (input `experiments-dir`, por defecto `.chaos`) |
| | `mobile-experiment` | Experimento de chaos móvil en dispositivos reales de Kobiton (blackbox o whitebox con el Chaos SDK); falla si el verdict no es Pass. El checkout de `platform-chaos-engineering` lo hace el workflow antes (input `experiments-dir`, por defecto `.chaos`) |
| **iac** | `terraform` | Root module de Terraform con estado en Azure Storage: init, validate, plan y apply / destroy del mismo plan. Requiere `azure-login` |
| | `terragrunt` · `terragrunt-validate` · `terragrunt-setup` | Plan / apply de una unidad de Terragrunt (mismo resumen y `plan-hash` que `terraform`; `module-dir` para las siguientes) · formato + validate de todas las unidades sin credenciales · instalación |
| | `terraform-cost-comment` | Un comentario en el PR con el costo mensual de todos los planes (Infracost) |
| | `terraform-validate` | fmt + validate + `terraform test` de cada módulo o stack de una carpeta, sin credenciales |
| | `terraform-policy` · `terraform-cost` | Políticas OPA / Rego sobre el plan con Conftest · costo mensual del plan con Infracost y umbral opcional |
| **delivery** | `container-build` | Imagen solo runtime con el binario ya construido en el runner |
| | `gitops-promote` · `gitops-history` · `deploy-verify` | GitOps deploy/rollback: escribe `image.tag` y, con `registry`, `platform.registry` en el `values.yml` del servicio (con `deploy-mode` fija `deployer` en `app.yml`: `helm` o `gitops`) · versión destino de rollback · Argo CD + Rollout o Deployment Healthy |
| | `deploy-checks` | Verificación post-deploy de solo lectura (pods, endpoints, ingress, secretos sin valores, workload identity, HPA, PDB, cuota, eventos) con resumen en el job; expandido en el primer despliegue. Publica las rutas HTTP del readiness y el liveness del workload (outputs `readiness-path` y `liveness-path`). Requiere `aks-connect` |
| | `helm-deploy` | Despliega el microservicio con Helm (`deployer: helm`) y vuelve a la revisión anterior si falla. Requiere `aks-connect` y `gitops-promote` |
| | `helm-validate` | `values.schema.json` + render por ambiente (`environments`; `helm/` solo admite `values-dev.yml`, `values-qa.yml` y `values-prod.yml`, completos → GitOps) + Kyverno CLI (políticas CEL; Deny bloquea, Audit avisa) |
| | `gitops-diff` | En un PR de `platform-gitops-aks`, renderiza las apps afectadas en base y head y comenta el diff de manifiestos |
| | `deploy-freeze-check` | Congelamiento de prod (variable de organización `DEPLOY_FREEZE`): corta el pipeline con una ventana vigente sin excepción para el repo (un JSON inválido también) |
| | `deploy-freeze-window` | Administra las ventanas de `DEPLOY_FREEZE`: `enable` / `except` / `disable` |
| **release** | `version-resolve` | Versión desde CHANGELOG: `dev` (vX.Y.Z-dev.N), `rc`, `final` |
| | `build-number` | Build number móvil secuencial (último tag `build/N` + 1); con `reserve` crea el tag de forma atómica |
| | `release-cut` | Corta la rama desde la base correcta: `release/X.Y.Z` desde `main`; hotfix `release/X.Y.Z` desde la versión publicada. Versión por commits; PR `chore(release)` con el CHANGELOG |
| | `release-tag` | Tag rc / final vía API + GitHub Release, idempotente (con assets para Functions/móvil, `copy-rc-assets`, final como `prerelease`) |
| | `release-publish` | Publica el Release final (pre-release → Latest) tras verificar prod |
| | `tbd-cherry-pick` | Lleva un fix ya fusionado en main a `release/X.Y.Z` (push directo o PR, según conflictos) |
| | `release-readiness` | prod: versión certificada `vX.Y.Z` (tag + Release pre-release creados por la App en el sign-off de QA), rc de origen, integrada en la rama; publicada = se niega (usar rollback) |
| **change-management** | `ivanti-change-open` | Ivanti Neurons for ITSM (OData + REST API key): abre el cambio con las evidencias del pipeline; campos configurables por tenant con `fields-json` |
| | `ivanti-change-approval` | Espera la aprobación del cambio (CAB): rechazo o plazo vencido = no se despliega |
| | `ivanti-change-close` | Cierra el cambio con el resultado del deploy (éxito / fallo / cancelado) y su estado |
| | `jira-sync` | Sincroniza los tickets Jira de un cambio (claves, título del PR o commits): comentario, fixVersion y transición. Jira Cloud o Server / Data Center |
| **observability** | `dynatrace-deployment` | Evento `CUSTOM_DEPLOYMENT` (Events API v2) sobre las entidades del servicio; con `verify-minutes` revisa los problemas que Davis abrió desde el despliegue (`fail-on-problems` para cortar) |
| | `dora-metrics` | Métricas DORA del repositorio (frecuencia, lead time, tasa de fallos y recuperación) desde Deployments y los runs de prod y rollback |
| **platform-engineering** | `port-report` | UPSERT en Port sin bloquear |
| | `js-actions-build` · `js-actions-publish` | Compila las actions TypeScript del workspace pnpm y devuelve los `dist/` cambiados · los commitea firmados y publica el tag `vX.Y.Z` |
| **self-service** | `authorize` | El actor debe estar en el equipo que exige la operación (`<vertical>-dev`, operación en prod, o plataforma para lo administrativo); delega en Port si el dispatcher es de confianza |
| | `ownership-resolve` · `service-resolve` | Vertical y squad o team (custom properties `cp_*` del repo, o inputs) y los equipos por rol de la vertical (`<vertical>-dev`, `-dev-lt`, `-qa`) · namespace y Rollout desde `platform-gitops-aks/envs` |
| | `fleet-base-image-patch` | Parchea la imagen base en una flota de repos: rama `release/X.Y.(Z+1)` desde la última versión publicada con el `FROM` actualizado |
| | `github-org-custom-properties` | Esquema de custom properties de la organización (`cp_vertical`, `cp_squad`, `cp_team`, `cp_technology`, `cp_sonar_quality_gate`): plan + aplicación idempotente sin quitar valores |
| | `github-identity-request` | Alta o baja de la identidad de Azure de una combinación vertical + squad o team + technology: valida contra `platform-infrastructure/catalog` (`verticales.json`, `tecnologias.json`) y abre un PR con `environments/<ambiente>/tribus/registro.json` |
| | `github-identity-publish` | Publica el client ID y el Key Vault de cada identidad de un ambiente en la variable de organización `AZURE_GH_IDENTITIES` |
| | `github-oidc-subject` | Plantilla del subject OIDC (`repository_owner_id`, `repo_property_cp_vertical`, `repo_property_cp_squad` o `repo_property_cp_team`, `repo_property_cp_technology`, `environment`) en los repos de una combinación; `dry-run` por defecto |
| | `github-repo-create` · `github-repo-protect` · `github-repo-environments` | Repo con dueño, permisos, seguridad, CODEOWNERS y golden path en un commit firmado (`adopt` regulariza uno existente) · rulesets, bypass y environments · solo environments |
| | `github-org-vault-secrets` | Visibilidad de los secretos de Vault: cada `<DEV\|QA\|PROD>_<clave>_VAULT_*` queda solo para los repos a los que el catálogo `vault-approles.yml` les asigna esa clave; `dry-run` por defecto |
| | `github-repo-vars` | Variables de GitHub Actions como código: sincroniza `vars/<repo>/repo.yml` y `vars/<repo>/<environment>.yml` con cada repo (`plan` \| `apply` \| `import`); borra las no declaradas. Cada repo hereda antes `vars/_verticales/<cp_vertical>/` y su subcarpeta de dominio; lo del repo gana y el plan muestra el origen de cada variable |
| | `github-repo-archive` · `github-repo-access` | Archiva un repo (con confirmación y sin despliegues vigentes) · acceso de otro equipo (nunca admin). Por la API de GitHub |
| | `github-team` | Equipo por rol de una vertical (`<vertical>-dev`, `-dev-lt`, `-qa`; visible, sin padre) y alta/baja de miembros de la organización con rol member, por la API de GitHub (sin Terraform). Solo DevSecOps |
| | `github-workflow-dispatch` | Ejecuta el workflow de un repo (`workflow_dispatch`) validando antes el trigger, los inputs declarados, los obligatorios y los valores `choice`/`boolean`; opcionalmente espera la conclusión |
| | `jira-config` | Configuración de Jira Cloud como código (estados, workflows, esquemas y Automation): plan, apply o create-project. Nunca borra |
| | `github-package-download` | Última versión final (`X.Y.Z`) de un package de GitHub Packages (maven, npm o container) con `SHA256SUMS` |
| | `aks-cluster-report` | Reporte de solo lectura de un AKS por secciones (`cluster` solo ARM · `nodes` · `pods` · `network`), una lectura por recurso |
| | `aks-restart-workload` · `aks-diagnostics` | Reinicio de Rollout/Deployment (`kind: auto` detecta cuál) esperando Healthy · diagnóstico de solo lectura con hallazgos y causa probable por pod |
| | `functionapp-restart` | Reinicio de Function App / slot + estado Running + health |
| | `credentials-expiry` | Vencimientos de certificados (PEM/DER/P12), perfiles `.mobileprovision`, tokens de SonarQube y Dynatrace y fechas declaradas (`nombre=YYYY-MM-DD`); output `report` para Teams |
| | `platform-config-register` | Abre un PR en `platform-workflows` con los archivos de configuración vacíos (env-vars, secrets-hv, secrets-kv) de un repo nuevo |
| | `github-repo-vars-register` | Abre un PR en `platform-selfservice` con `vars/<repo>/repo.yml` desde la plantilla de variables del golden path de un repo nuevo |
| | `gitops-service-register` | Alta de un servicio en `platform-gitops-aks` (PR con `app.yml` en `deployer: pending` y `values.yml` mínimo por ambiente, que hereda lo común de `_platform.yml`; el registry lo escribe `gitops-promote` en el primer despliegue y el dominio es del servicio; y namespace en el AppProject) |
| | `gitops-namespace-quota` | Cuota del namespace de un servicio en un ambiente (PR) |
| | `gitops-preview` | Ambientes efímeros por PR (commit): `create`, `destroy` o `cleanup` (PR cerrados o vencidos) |
| | `github-repo-integrations` | Variables de integración de un repo desde una lista permitida (sin URLs ni variables que relajen controles) |
| | `github-security-alerts` · `github-access-review` | Alertas de GHAS por vertical y squad o team, con SLA · revisión de accesos para auditoría (CSV) |
| | `github-user-offboard` | Baja de una persona: inventario y retiro de sus equipos, accesos directos y, opcional, la organización |
| **domains/backend-api** | `openapi-lint` · `breaking-changes` · `apim-api` · `apim-publish` | Spectral · oasdiff contra la base · APIs de APIM definidas en el repo (`validate`, `publish`, `smoke`) · import directo con política base |
| **domains/backend-fun/azure-functions** | `deploy` · `slot-swap` · `function-key` | config-zip + `APP_VERSION` + health · swap staging→prod verificando versión · llave enmascarada para pruebas |
| **domains/backend-ms/appservice** | `deploy` · `slot-swap` | Imagen de ACR en la Web App o su slot (`az webapp config container set`) + `APP_VERSION` + health · swap staging→prod verificando versión |
| **domains/backend-ms/db-migration** | — | Flyway (`validate` / `info` / `migrate`) o Liquibase (`validate` / `status` / `update`) con las imágenes oficiales fijadas por digest; credenciales solo por variables de entorno del contenedor |
| **domains/library/build** | — | `mode: verify` (build + pruebas + Sonar con el scanner del stack) · `mode: package` (fija la versión y empaqueta sin pruebas en `stage-dir`: repositorio Maven local o tarball npm; no publica) |
| **domains/library/publish** | — | Publica tal cual el paquete de `stage-dir` en GitHub Packages, Nexus o el registro (ios). Idempotente |
| **domains/mobile/android/package/test** · **ios/package/test** · **react-native/package/test** | — | Verificación en un solo paso: setup, lint, pruebas, cobertura, Sonar y reporte de pruebas, por plataforma |
| **domains/mobile/android/package/library-package** · **ios/package/library-package** | — | Empaqueta la librería (AAR o XCFramework) en `stage-dir` con la versión del pipeline, para `library/publish` |
| **domains/mobile/ios/distribute/library-distribute** | — | iOS binario: podspec en el repo de Specs de CocoaPods y, con https, `Package.swift` con `binaryTarget` + tag en el repo SPM; commits firmados por la App. Una versión publicada no se reemplaza |
| **domains/mobile/android/distribute/crashlytics-symbols** · **domains/mobile/ios/distribute/crashlytics-symbols** | — | Sube los símbolos del build (mapping.txt, .so o dSYM) a Firebase Crashlytics con Workload Identity Federation |
| **domains/mobile/android/package/firebase-test-lab** · **ios/package/firebase-test-lab** | — | Pruebas en Firebase Test Lab con gcloud (WIF): android `robo` (sin escribir pruebas) o `instrumentation`, ios XCTest; resultado por dispositivo en el resumen, falla si alguna prueba falla |
| **domains/mobile/android/package/app-size** · **ios/package/app-size** | — | Tamaño de APK / AAB o de la IPA (también sin comprimir) en el resumen y presupuesto opcional (`max-mb`, `max-growth-percent` sobre `baseline-bytes`) |
| **domains/mobile/android/package/store-compliance** · **ios/package/store-compliance** | — | Revisiones previas a las tiendas (bundletool, targetSdk y permisos · PrivacyInfo y perfil embebido). Por defecto solo anota |
| **domains/mobile/android/distribute/dynatrace-symbols** · **domains/mobile/ios/distribute/dynatrace-symbols** | — | Símbolos a Dynatrace por versión: android `mapping.txt` por API (`PUT /api/config/v1/symfiles/…`), ios dSYM con DTXDssClient (macOS, sha256 verificado). Cada plataforma recibe solo sus inputs |
| **domains/mobile/android/distribute/firebase-distribute** · **ios/distribute/firebase-distribute** · **android/distribute/kobiton-upload** · **ios/distribute/kobiton-upload** | — | Firebase App Distribution (WIF) · App Repository de Kobiton (`uploadUrl` → S3 → `POST /apps`; outputs `app`, `version-id`, `app-id`) |
| **domains/mobile/android/distribute/google-play** · **ios/distribute/app-store** | — | fastlane supply (upload/promote/halt) · fastlane + Spaceship (TestFlight/submit/pause) |
| **domains/mobile/android/config/dexguard-setup** | — | Prepara DexGuard para Gradle (distribución verificada o plugin de Guardsquare) y retira las credenciales al terminar |
| **domains/mobile/ios/config/p12-validate** · **keychain-import** · **profile-install** · **profile-validate** | — | Firma iOS: valida el .p12 · keychain temporal que se borra al final · instala perfiles · valida perfiles |
| **domains/mobile/ios/config/xcode-build-settings** · **xcode-project-settings** · **app-config** · **xcode-archive** · **xcode-export** | — | Build granular de iOS: lee y escribe build settings · placeholders y versión · archive · export de la IPA con sha256 |
| **domains/mobile/ios/config/ixguard-install** · **ixguard-toolchain** · **ixguard-obfuscate** · **testflight-build-check** | — | iXGuard: instala el .pkg verificando sha256 · post-action de archive idempotente + `TOOLCHAINS` · protege el .xcarchive · App Store Connect: falla si el build number ya existe para la versión |

## Convenciones

- Actions de terceros **solo oficiales** (GitHub o el fabricante de la herramienta: `actions`, `github`, `azure`, `docker`, `hashicorp`, `google-github-actions`, `aquasecurity`, `SonarSource`, `gradle`, `anchore`, `sigstore`, `port-labs`, `zaproxy`, `pnpm`, `ruby`, `hadolint`, `oasdiff`, `fortify`), fijadas por SHA de 40 caracteres con la versión en comentario; internas por tag inmutable. Si no hay una oficial, se crea una action propia (p. ej. `ios/config/xcode-select`, `android/config/sdk-setup`, `commit-lint`). `ci-lint.yml` y `workflow-lint` lo verifican.
- Cada input con `description` y `required`; el primer step valida formato/rango (los `action.yml` no soportan `type`).
- Datos controlables por usuarios solo vía `env:`; nunca se escribe en `GITHUB_ENV`/`GITHUB_PATH` (se usan outputs de step), salvo rutas de herramientas validadas que los pasos siguientes necesitan como entorno (`shared/github-api`, `android/config/sdk-setup`).
- `ci-lint.yml` exige la estructura `<dominio>/<action>/action.yml`, inputs documentados y usados, y pinning; y para las actions JavaScript, formato + typecheck + tests + build (pnpm).
- `domains/` agrupa las actions específicas de un tipo de componente; el resto de dominios son transversales a todos los stacks.
- Ninguna action sube artifacts: las que generan reportes o binarios exponen los outputs `<tipo>-artifact-name` y `<tipo>-artifact-path` (`reports`, `test-results`, `sonar-report`, `jacoco-report`, `dist`), y el workflow que las llama sube con `actions/upload-artifact` en su propio step, con `if: ${{ !cancelled() && steps.<id>.outputs.<tipo>-artifact-path != '' }}`, la retención y `if-no-files-found`. Así el artifact queda visible en el workflow y no se pierde dentro de la action. Las actions que agrupan a otras (`backend-ms/test`, `library/build`, `mobile/*/package/test`) reenvían esos outputs.
- Mensajes: las anotaciones (`::error::`, `::warning::`, `core.warning`) quedan para lo que el equipo debe corregir y aparecen en el resumen del run. Lo informativo o esperado (capas de configuración que no existen, "sin variables", pasos omitidos, qué se va a hacer y su resultado) va solo al log con prefijo y color: `[INFO]` (cian), `[OK]` (verde), `[SKIP]` (gris) y `[WARN]` (amarillo, aviso sin anotación). En bash: `printf '\033[36m[INFO]\033[0m %s\n' "mensaje"` (32 `[OK]`, 90 `[SKIP]`, 33 `[WARN]`); en TypeScript: `log.info|ok|skip|warn` de `@platform-actions/lib/log`. Los pasos bash son cortos y directos: sin `set -euo pipefail` (`shell: bash` ya corre con `-e -o pipefail`; los workflows fijan `defaults.run.shell: bash`), sin `trap` de `[OK]` y sin detecciones o fallbacks para casos raros. Se validan con regex los inputs que terminan en comandos.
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
shared/                actor-validate · repo-properties · build-task · clean-dependency-config
release/               release-tag · build-number · release-publish · release-cut · tbd-cherry-pick · release-readiness
delivery/              gitops-history
platform-engineering/  js-actions-publish
self-service/          authorize · ownership-resolve · service-resolve · github-repo-create · github-repo-protect
                       github-repo-environments · github-repo-vars · github-org-vault-secrets · github-repo-diagnose · github-actions-cache-clean · github-org-custom-properties
                       github-identity-request · github-identity-publish · github-oidc-subject
                       github-workflow-dispatch · github-package-download · fleet-base-image-patch · github-team
                       github-repo-archive · github-repo-access · jira-config · platform-config-register · github-repo-vars-register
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
