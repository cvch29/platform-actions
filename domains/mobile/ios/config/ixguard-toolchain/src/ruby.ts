export const TITLE = 'IXGuard ToolChain';

export const RUBY = `
require "json"
require "rexml/document"
begin
  require "xcodeproj"
rescue LoadError
  warn "Falta la gem xcodeproj (viene con CocoaPods): gem install xcodeproj"
  exit 2
end
include REXML
Encoding.default_external = Encoding::UTF_8

req = JSON.parse(File.read(ARGV[0]))
scheme_name = req["scheme"]

project_path =
  if req["workspace"].to_s.empty?
    req["project"]
  else
    ws = Xcodeproj::Workspace.new_from_xcworkspace(req["workspace"])
    ws.schemes[scheme_name] or abort "El scheme #{scheme_name} no es compartido en el workspace (márcalo como Shared en Xcode)"
  end
project = Xcodeproj::Project.open(project_path)

target = project.targets.find { |t| t.name == req["target"] }
abort "No existe el target #{req["target"]} en #{project_path} (hay: #{project.targets.map(&:name).join(", ")})" if target.nil?

scheme_path = File.join(Xcodeproj::XCScheme.shared_data_dir(project.path), "#{scheme_name}.xcscheme")
abort "No existe el scheme compartido #{scheme_path}" unless File.exist?(scheme_path)
scheme = Xcodeproj::XCScheme.new(scheme_path)
archive = scheme.archive_action
abort "El scheme #{scheme_name} no tiene ArchiveAction" if archive.nil?

reference = XPath.first(scheme.doc, "//BuildableReference[@BlueprintIdentifier='#{target.uuid}']")
abort "El scheme #{scheme_name} no referencia al target #{target.name}" if reference.nil?

post = archive.xml_element.elements["PostActions"] || archive.xml_element.add_element("PostActions")
removed = 0
post.elements.to_a("ExecutionAction").each do |action|
  content = action.elements["ActionContent"]
  next unless content && content.attributes["title"] == "${TITLE}"
  post.delete_element(action)
  removed += 1
end

action = post.add_element("ExecutionAction", {
  "ActionType" => "Xcode.IDEStandardExecutionActionsCore.ExecutionActionType.ShellScriptAction"
})
content = action.add_element("ActionContent", { "title" => "${TITLE}", "scriptText" => req["script"] })
env = content.add_element("EnvironmentBuildable")
env.add_element(reference.deep_clone)

scheme.save!
puts "Post-action de archive escrita en #{scheme_path} (reemplazadas: #{removed})"
`;
