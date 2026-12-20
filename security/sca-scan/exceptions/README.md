# Excepciones de Trivy (SCA)

Un archivo por repositorio: `<nombre-del-repo>.trivyignore`. La action `security/sca-scan` lo aplica al gate de Trivy
del repo. Sin archivo, no hay excepciones. El `.trivyignore` del repo ya no se usa.

Formato (`.trivyignore` de Trivy), una vulnerabilidad por línea, con vencimiento obligatorio por convención de
plataforma y la justificación en la línea anterior:

```
# Sin fix en la versión soportada por el SDK; mitigado por X. Ticket SEC-123.
CVE-2025-12345 exp:2027-03-31
```

- Al vencer (`exp:`), Trivy vuelve a reportar la vulnerabilidad y el pipeline avisa con un warning.
- Cada excepción entra por PR a platform-actions con aprobación de DevSecOps.
