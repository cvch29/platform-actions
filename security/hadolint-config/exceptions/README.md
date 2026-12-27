# Excepciones de Hadolint

Un archivo por repositorio: `<nombre-del-repo>.txt`, con una regla por línea (`DLxxxx` o `SCxxxx`). `security/hadolint-config` las agrega a `ignored` de la configuración de plataforma (`../hadolint.yaml`) para ese repo. Sin archivo, no hay excepciones. El `.hadolint.yaml` del repo ya no se usa.

Cada excepción entra por PR a platform-actions con aprobación de DevSecOps, con la justificación en la descripción del PR.
