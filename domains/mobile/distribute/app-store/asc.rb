# frozen_string_literal: true

# Operaciones de App Store Connect con Spaceship (incluido en fastlane):
#   submit <key.json> <bundle-id> <version> <build>  -> crea/actualiza la versión, asocia el build,
#                                                       activa phased release y envía a revisión
#   pause  <key.json> <bundle-id> <version> 0        -> pausa el phased release (rollback móvil)
require 'spaceship'
require 'json'

op, key_path, bundle_id, version, build_number = ARGV
abort('uso: asc.rb <submit|pause> <key.json> <bundle-id> <version> <build>') unless %w[submit pause].include?(op)

key = JSON.parse(File.read(key_path))
token = Spaceship::ConnectAPI::Token.create(key_id: key['key_id'], issuer_id: key['issuer_id'], key: key['key'])
Spaceship::ConnectAPI.token = token

app = Spaceship::ConnectAPI::App.find(bundle_id) or abort("App #{bundle_id} no encontrada")

case op
when 'submit'
  app_version = app.get_edit_app_store_version(platform: Spaceship::ConnectAPI::Platform::IOS) ||
                app.create_app_store_version(version_string: version, platform: Spaceship::ConnectAPI::Platform::IOS)
  app_version.update(attributes: { version_string: version }) if app_version.version_string != version
  build = Spaceship::ConnectAPI::Build.all(app_id: app.id, version: version, build_number: build_number).first
  abort("Build #{version} (#{build_number}) no está en TestFlight") unless build
  app_version.select_build(build_id: build.id)
  app_version.create_app_store_version_phased_release(attributes: { phasedReleaseState: 'INACTIVE' }) unless app_version.app_store_version_phased_release
  submission = app.create_review_submission(platform: Spaceship::ConnectAPI::Platform::IOS)
  submission.add_app_store_version_to_review_items(app_store_version_id: app_version.id)
  submission.submit_for_review
  puts "Enviado a revisión #{version} (#{build_number}) con phased release"
when 'pause'
  live = app.get_live_app_store_version(platform: Spaceship::ConnectAPI::Platform::IOS)
  abort("La versión en vivo es #{live&.version_string}, no #{version}") unless live && live.version_string == version
  phased = live.app_store_version_phased_release or abort('La versión no tiene phased release activo')
  phased.pause
  puts "Phased release de #{version} pausado"
end
