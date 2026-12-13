plugin "terraform" {
  enabled = true
  preset  = "recommended"
}

plugin "azurerm" {
  enabled = true
}

rule "terraform_unused_declarations" {
  enabled = false
}
