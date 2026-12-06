# platform-actions

Composite actions organizadas **por dominio**, una responsabilidad por action. Se consumen con tag inmutable:

```yaml
uses: cvch29/platform-actions/<dominio>/<action>@v3.0.0
uses: cvch29/platform-actions/domains/<familia>/<stack>/<action>@v3.0.0
```

```
platform-actions/
├── shared/                         base común (versión, tags, OIDC, AKS, change detection, back-merge)
├── quality/                        gobierno de PR/commits, Sonar, lint de CI
├── security/                       SAST, SCA, secretos, IaC, imagen, supply chain, DAST, SAST móvil
├── testing-automation/             Karate, k6, Appium en Kobiton
├── chaos-engineering/              Litmus
├── platform-engineering/           imagen, GitOps, despliegue, contrato Helm, release readiness, Port
└── domains/
    ├── backend-ms/                 microservicios en AKS (contenedor)
    │   ├── java/                   setup · build-test · dist
    │   ├── nodejs/                 setup · build-test · dist
    │   └── golang/                 setup · build-test · dist
    ├── backend-fun/                Azure Functions
    │   ├── python/                 setup · build-test · package
    │   └── azure-functions/        deploy · slot-swap · function-key
    ├── backend-api/                contrato y publicación: openapi-lint · breaking-changes · apim-publish
    └── mobile/
        ├── android/                setup · build-test · build-release
        ├── ios/                    setup · build-test · build-release
        ├── react-native/           setup · build-test (el binario lo hacen android/ios tras expo prebuild)
        └── distribute/             firebase · google-play · app-store
```

Cada stack implementa el mismo contrato, así los workflows de plataforma solo eligen el stack:

| Paso | Java | Node.js | Go | Python (Functions) | Android | iOS | React Native |
|---|---|---|---|---|---|---|---|
| `setup` | Temurin + Maven + Nexus | Node + npm + Nexus | Go + GOPROXY Nexus | Python + pip Nexus | JDK + SDK + Gradle | Xcode + XcodeGen + Pods | Node + `expo prebuild` |
| `build-test` | `mvn verify` + JaCoCo | `npm ci` + audit signatures + lint + jest + build | gofmt + vet + `-race` + cobertura + govulncheck | ruff + pytest-cov + pip-audit | lint + unit + JaCoCo + assembleDebug | xcodebuild test + xccov→Sonar | tsc + eslint + jest + expo-doctor |
| artefacto | `dist`: capas Spring Boot | `dist`: `dist/` + deps prod | `dist`: binario estático | `package`: zip Run-From-Package | `build-release`: AAB/APK firmados | `build-release`: IPA firmado | android/ios `build-release` |

## Catálogo

| Dominio | Action | Qué hace |
|---|---|---|
| **shared** | `changed-files` | Clasifica los cambios (app / CI / docs) para correr solo lo que aplica |
| | `version-resolve` | Versión desde CHANGELOG: `dev` (vX.Y.Z-dev.N), `rc`, `final` + build number |
| | `release-tag` | Tag rc / final vía API + GitHub Release (con assets para Functions/móvil) |
| | `gitflow-backmerge` | PR automático `main → develop` tras liberar |
| | `azure-login` / `aks-connect` | OIDC sin client secret / credenciales AKS + kubelogin |
| **quality** | `pr-governance` | Título `tipo(scope): asunto [TICKET]`, flujo de ramas TBD/GitFlow, CHANGELOG, plantilla, tamaño |
| | `commit-lint` | commitlint, merge commits, commits firmados |
| | `sonar-scan` | SonarQube (`maven` o scanner CLI con propiedades extra) + Quality Gate |
| | `workflow-lint` | yamllint, actionlint, zizmor, pinning por SHA |
| **security** | `codeql-scan` · `sca-scan` · `secrets-scan` | GHAS CodeQL · Trivy fs · TruffleHog |
| | `iac-scan` · `container-scan` · `sbom-sign` | Hadolint + Trivy config · Trivy image · SBOM SPDX + Cosign keyless |
| | `dast-scan` | ZAP baseline / API (Fortify cuando esté licenciado) |
| | `mobile-sast` | mobsfscan → SARIF (Android/iOS/RN) |
| **testing-automation** | `karate-tests` | `@smoke` / `@regression` por port-forward o URL (llave de Function por entorno) |
| | `k6-performance` | `TestRun` de k6-operator (Service interno o URL) |
| | `kobiton-appium` | Sube el binario a Kobiton y corre WebdriverIO en dispositivos reales |
| **chaos-engineering** | `litmus-experiment` | Renderiza la plantilla `ChaosEngine` y exige verdict `Pass` |
| **platform-engineering** | `container-build` · `image-promote` | Imagen solo runtime / rc → final con el mismo digest |
| | `gitops-promote` · `gitops-history` · `deploy-verify` | GitOps deploy/rollback · versión destino de rollback · Argo CD + Rollout Healthy |
| | `helm-validate` | `values.schema.json` + render + Kyverno CLI |
| | `release-readiness` | Último rc, no liberado, integrado en la rama, gates en verde |
| | `port-report` | UPSERT en Port sin bloquear |
| **domains/backend-api** | `openapi-lint` · `breaking-changes` · `apim-publish` | Spectral (ruleset propio) · oasdiff contra la base · import en APIM + política base |
| **domains/backend-fun/azure-functions** | `deploy` · `slot-swap` · `function-key` | config-zip + `APP_VERSION` + health · swap staging→prod verificando versión · llave enmascarada para pruebas |
| **domains/mobile/distribute** | `firebase` · `google-play` · `app-store` | App Distribution (WIF) · fastlane supply (upload/promote/halt) · fastlane + Spaceship (TestFlight/submit/pause) |

## Convenciones

- Actions de terceros fijadas por SHA de 40 caracteres con la versión en comentario; internas por tag inmutable.
- Cada input con `description` y `required`; el primer step valida formato/rango (los `action.yml` no soportan `type`).
- Datos controlables por usuarios solo vía `env:`; nunca se escribe en `GITHUB_ENV`/`GITHUB_PATH` (se usan outputs de step).
- `ci-lint.yml` exige la estructura `<dominio>/<action>/action.yml`, inputs documentados y usados, y pinning.
- `domains/` agrupa las actions específicas de un tipo de componente; el resto de dominios son transversales a todos los stacks.
- SemVer: mover o renombrar una action = MAJOR (v2 → v3 al crear `domains/` y mover `setup-java-maven`, `maven-verify` y `java-app-dist`).
