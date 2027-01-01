[.items[] | select((.involvedObject.name // "") | startswith($n))] | sort_by(.lastTimestamp // .eventTime // "") | .[-40:][] |
"\(.lastTimestamp // .eventTime // "-") \(.type) \(.involvedObject.kind)/\(.involvedObject.name) \(.reason) (x\(.count // 1)): \(.reason as $r | .message // "" | if ($r | test("Mount")) and length > 400 then "…" + .[-400:] else .[0:300] end)"
