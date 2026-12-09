# platform-actions

Composite actions organizadas **por dominio**, una responsabilidad por action. Se consumen con tag inmutable:

```yaml
uses: cvch29/platform-actions/<dominio>/<action>@main
uses: cvch29/platform-actions/domains/<familia>/<stack>/<action>@main
```

```
platform-actions/
├── lib/github-api.sh               cliente de la API de GitHub (REST / GraphQL con curl + jq): reemplaza a GitHub CLI
├── shared/                         base común (versión, tags, OIDC, AKS, change detection, back-merge)
├── quality/                        gobierno de PR/commits, Sonar, lint de CI
├── security/                       SAST, SCA, secretos, IaC, imagen, supply chain, DAST, SAST móvil
├── testing-automation/             Karate, k6, Appium en Kobiton
├── chaos-engineering/              Litmus
├── platform-engineering/           imagen, GitOps, despliegue, contrato Helm, release readiness, Port
├── self-service/                   autoservicio (platform-selfservice): equipos tribu/squad, repos, acceso, AKS, Functions
└── domains/
    ├── backend-ms/                 microservicios en AKS (contenedor) · build: un solo paso que ejecuta setup · build-test · Sonar · dist del stack
    │   ├── java/                   setup · build-test · dist
    │   ├── nodejs/                 setup · build-test · dist
    │   └── golang/                 setup · build-test · dist
    ├── backend-fun/                Azure Functions
    │   ├── python/                 setup · build-test · package
    │   └── azure-functions/        deploy · slot-swap · function-key
    ├── backend-api/                contrato y publicación: openapi-lint · breaking-changes · apim-publish
    ├── library/build/              librerías maven · gradle · npm: verify (pruebas + Sonar) · publish (GitHub Packages)
    └── mobile/
        ├── android/                setup · build-test · build-release
        ├── ios/                    setup · build-test · build-release
        ├── react-native/           setup · build-test (el binario lo hacen android/ios tras expo prebuild)
        └── distribute/             firebase · kobiton · google-play · app-store
```

Cada stack implementa el mismo contrato, así los workflows de plataforma solo eligen el stack:

| Paso | Java | Node.js | Go | Python (Functions) | Android | iOS | React Native |
|---|---|---|---|---|---|---|---|
| `setup` | Temurin + Maven + Nexus | Node + npm + Nexus | Go + GOPROXY Nexus | Python + pip Nexus | JDK + SDK + Gradle | Xcode + XcodeGen + Pods | Node + `expo prebuild` |
| `build-test` (`run-tests: false` = solo compilar) | `mvn verify` + JaCoCo | `npm ci` + audit signatures + lint + jest + build | gofmt + vet + `-race` + cobertura + govulncheck | ruff + pytest-cov + pip-audit | lint + unit + JaCoCo + assembleDebug | xcodebuild test + xccov→Sonar | tsc + eslint + jest + expo-doctor |
| artefacto (`dist`: `upload: false` cuando la imagen se construye en el mismo job) | `dist`: capas Spring Boot | `dist`: `dist/` + deps prod | `dist`: binario estático | `package`: zip Run-From-Package | `build-release`: AAB/APK firmados | `build-release`: IPA firmado | android/ios `build-release` |

## Catálogo

| Dominio | Action | Qué hace |
|---|---|---|
| **shared** | `github-api` | Deja `lib/github-api.sh` disponible en un workflow (exporta `GITHUB_API_SH`). Las actions lo usan directo con `github_api() { bash "$GITHUB_ACTION_PATH/../../lib/github-api.sh" "$@"; }`. **No se usa GitHub CLI (`gh`)**: toda llamada es REST / GraphQL con el token del paso (`GH_TOKEN`), con `--paginate`, `--jq`, `-f`/`-F`, y subcomandos `release` (view, finals, download, create, publish), `pr` (find, create, auto-merge, comment) y `label ensure` |
| | `actor-validate` | Ejecutor del pipeline: permiso en el repo; manual/prod/rollback → squad dueño (custom properties o topics) o plataforma; bots de confianza (nunca en prod/rollback) |
| | `changed-files` | Clasifica los cambios (app / CI / docs) para correr solo lo que aplica |
| | `version-resolve` | Versión desde CHANGELOG: `dev` (vX.Y.Z-dev.N), `rc`, `final` + build number |
| | `release-tag` | Tag rc / final vía API + GitHub Release, idempotente (con assets para Functions/móvil, `copy-rc-assets`, final como `prerelease`) |
| | `release-publish` | Publica el Release final (pre-release → Latest) tras verificar prod |
| | `gitflow-backmerge` | PR automático `main → develop` tras liberar |
| | `tbd-cherry-pick` | TBD: PR automático `cherry-pick/pr-<N>-<X.Y.Z> → release/X.Y.Z` de un fix fusionado en `main` (commit firmado por la API, CHANGELOG bajo `## [X.Y.Z]`) |
| | `release-cut` | Corta la rama desde la base correcta. TBD: `release/X.Y.Z` desde `main`. GitFlow: `release/X.Y.Z` desde `develop`. Hotfix desde la versión publicada (`hotfix/X.Y.Z` en GitFlow). Versión por commits; PR `chore(release)` con el CHANGELOG |
| | `azure-login` / `aks-connect` | OIDC sin client secret / credenciales AKS + kubelogin |
| **quality** | `pr-governance` | Título `tipo(scope): asunto [TICKET]`, flujo de ramas TBD/GitFlow, CHANGELOG, plantilla, tamaño |
| | `commit-lint` | commitlint, merge commits, commits firmados |
| | `sonar-scan` | SonarQube + Quality Gate con el scanner de cada build: `maven` (Java), `gradle` (Android / Kotlin) o `cli` (Node, Go, Python, iOS, React Native). Dos análisis según el evento: **PR** (`pull_request`: `pullrequest.key/branch/base`) y **rama** (`push`, `workflow_dispatch` o `schedule` nocturno: `branch.name`). Siempre `projectName`, `projectVersion` = `<versión>-<run>` (input o CHANGELOG / pom / gradle.properties / package.json) y `sourceEncoding`. El repo **no necesita el plugin**: maven lo invoca por coordenadas con la versión fijada en la action (`maven-plugin-version`) y gradle lo inyecta con un init script (`gradle-plugin-version`) si el build no aplica `org.sonarqube`. **Visibilidad para el desarrollador:** descubre los reportes JaCoCo y Android Lint de todos los módulos (sin rutas a mano), excluye de cobertura lo indicado en `coverage-exclusions`, en ramas distintas de la principal fija `newCode.referenceBranch`, y publica la cobertura interactiva (artifact `jacoco-coverage-report`) y el resultado de Sonar —Quality Gate y sus condiciones, métricas, issues y hotspots— en el resumen del job, como anotaciones en el diff del PR y en el artifact `sonar-report`. El Quality Gate corta el job al final, con los reportes ya publicados |
| | `workflow-lint` | yamllint, actionlint, zizmor, pinning por SHA |
| **security** | `codeql-scan` · `sca-scan` · `secrets-scan` | GHAS CodeQL · Trivy fs · gitleaks (CLI fijado por versión + SHA256; commits del PR o historial completo) |
| | `codeql-config/<dominio>/<tecnología>/{pr,analysis}.yml` | Archivos de análisis CodeQL por dominio (`backend-ms`, `backend-fun`, `mobile`, `library`) y tecnología: `pr` (`security-extended`, en `pull_request`) y `analysis` (`security-and-quality`, en `push` / manual / nocturno), con `paths-ignore` por tecnología (`build`, `.gradle`, `node_modules`, `Pods`, `target`, `vendor`…). `codeql-scan` (input `config`) y `codeql-stack` (input `domain`) eligen el perfil por evento |
| | `iac-scan` · `container-scan` · `sbom-sign` | Hadolint + Trivy config · Trivy image · SBOM SPDX + Cosign keyless |
| | `dast-scan` | ZAP baseline / API (Fortify cuando esté licenciado) |
| | `mobile-sast` | mobsfscan → SARIF (Android/iOS/RN) |
| **testing-automation** | `karate-tests` | `@smoke` / `@regression` por port-forward o URL (llave de Function por entorno) |
| | `k6-performance` | `TestRun` de k6-operator (Service interno o URL) |
| | `kobiton-appium` | Corre WebdriverIO en dispositivos reales sobre `kobiton-app` (o sube `app-path` con `distribute/kobiton`) |
| **chaos-engineering** | `litmus-experiment` | Renderiza la plantilla `ChaosEngine` y exige verdict `Pass` |
| **platform-engineering** | `container-build` · `image-promote` | Imagen solo runtime con el binario ya construido en el runner / rc → final con el mismo digest |
| | `gitops-promote` · `gitops-history` · `deploy-verify` | GitOps deploy/rollback · versión destino de rollback · Argo CD + Rollout Healthy |
| | `helm-validate` | `values.schema.json` + render por ambiente (`environments`; `values.yaml` → `values-<env>.yaml` obligatorio → GitOps) + Kyverno CLI (políticas CEL; Deny bloquea, Audit avisa) |
| | `release-readiness` | prod: versión certificada `vX.Y.Z` (tag + Release pre-release creados por la App en el sign-off de QA), rc de origen, integrada en la rama; publicada = se niega (usar rollback) |
| | `port-report` | UPSERT en Port sin bloquear |
| | `terraform` | Root module con state en Azure Storage (Entra ID, sin llaves): init (`-lockfile=readonly`) → validate → plan (resumen en el job) → apply/destroy del mismo plan · `command: output` devuelve los outputs del state |
| **self-service** | `authorize` | El actor debe ser member/maintainer del squad o tribu dueño (o plataforma); delega en Port si el dispatcher es de confianza |
| | `ownership-resolve` · `service-resolve` | Tribu/squad y sus equipos (inputs o custom properties/topics del repo) · namespace y Rollout desde `platform-charts/envs` |
| | `github-team-create` · `github-team-members` | Equipo `tribu-<t>` o `squad-<t>-<s>` (hijo) con maintainers · alta/baja de miembros |
| | `fleet-base-image-patch` | Rama de parche por repo desde la versión en prod con el digest nuevo de la imagen base (sin checkout, commit firmado por la App); agrega al equipo de plataforma como reviewer de `release` y `prod` (`platform-reviewers-team`); reporte de flota por estado |
| | `github-org-custom-properties` | Esquema de custom properties de la organización (tribu, squad, family, stack, branching): plan + aplicación idempotente sin quitar valores |
| | `github-repo-create` · `github-repo-protect` · `github-repo-environments` | Repo (golden path) con propiedad, permisos, seguridad y CODEOWNERS (`adopt: true` regulariza un repo existente sin dueño) · rulesets + environments por TBD/GitFlow · solo environments dev/qa/release/prod (reviewers del squad, más plataforma con `platform-reviewers-team`, y deployment refs; la usa `github-repo-protect`) |
| | `github-repo-access` · `github-repo-archive` | Acceso de otro equipo (sin admin) · archivado con confirmación y chequeo GitOps |
| | `tf-github-repo` · `tf-github-repo-archive` | Igual que `github-repo-create` + `github-repo-protect` / `github-repo-archive`, con Terraform (state en Azure Storage; adopta con `import` lo creado con `gh`) |
| | `tf-github-team` · `tf-github-team-members` | Igual que `github-team-create` / `github-team-members`, con Terraform (leer-modificar-aplicar sobre el state del equipo) |
| | `tf-github-repo-access` | Igual que `github-repo-access`, con Terraform (mapa de accesos del repo en su state) |
| | `github-workflow-dispatch` | Ejecuta el workflow de un repo (`workflow_dispatch`) validando antes el trigger, los inputs declarados, los obligatorios y los valores `choice`/`boolean`; opcionalmente espera la conclusión |
| | `github-package-download` | Última versión final (`X.Y.Z`) de un package de GitHub Packages (maven, npm o container) con `SHA256SUMS` |
| | `aks-cluster-report` | Reporte de solo lectura de un AKS por secciones (`cluster` solo ARM · `nodes` · `pods` · `network`), una lectura por recurso |
| | `aks-restart-workload` · `aks-diagnostics` | Reinicio de Rollout/Deployment esperando Healthy · diagnóstico de solo lectura |
| | `functionapp-restart` | Reinicio de Function App / slot + estado Running + health |
| **domains/backend-api** | `openapi-lint` · `breaking-changes` · `apim-publish` | Spectral (ruleset propio) · oasdiff contra la base · import en APIM + política base |
| **domains/backend-fun/azure-functions** | `deploy` · `slot-swap` · `function-key` | config-zip + `APP_VERSION` + health · swap staging→prod verificando versión · llave enmascarada para pruebas |
| **domains/library/build** | — | `mode: verify` (build + pruebas + Sonar con el scanner del stack) · `mode: publish` (fija la versión y publica en GitHub Packages; idempotente en maven y npm) |
| **domains/mobile/dynatrace-symbols** | — | Símbolos a Dynatrace por versión: android `mapping.txt` por API (`PUT /api/config/v1/symfiles/…`), ios dSYM con DTXDssClient (macOS, sha256 verificado) |
| **domains/mobile/distribute** | `firebase` · `kobiton` · `google-play` · `app-store` | App Distribution (WIF) · App Repository de Kobiton (`uploadUrl` → S3 → `POST /apps`; outputs `app`, `version-id`, `app-id`) · fastlane supply (upload/promote/halt) · fastlane + Spaceship (TestFlight/submit/pause) |

## Convenciones

- Actions de terceros fijadas por SHA de 40 caracteres con la versión en comentario; internas por tag inmutable.
- Cada input con `description` y `required`; el primer step valida formato/rango (los `action.yml` no soportan `type`).
- Datos controlables por usuarios solo vía `env:`; nunca se escribe en `GITHUB_ENV`/`GITHUB_PATH` (se usan outputs de step).
- `ci-lint.yml` exige la estructura `<dominio>/<action>/action.yml`, inputs documentados y usados, y pinning.
- `domains/` agrupa las actions específicas de un tipo de componente; el resto de dominios son transversales a todos los stacks.
- SemVer: mover o renombrar una action = MAJOR (v2 → v3 al crear `domains/` y mover `setup-java-maven`, `maven-verify` y `java-app-dist`).
