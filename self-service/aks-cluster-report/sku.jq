[.[] | select(.name == $s)][0] // {}
| {($s): {
    family: .family,
    vcpus: ([.capabilities[]? | select(.name == "vCPUs") | .value][0]),
    memoryGB: ([.capabilities[]? | select(.name == "MemoryGB") | .value][0])
  }}
