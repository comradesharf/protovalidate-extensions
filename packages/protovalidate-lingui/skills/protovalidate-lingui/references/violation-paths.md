# Route CEL violations to initializer fields

## Generate from the annotated schema

Check that the installed adapter includes `proto/protovalidate/lingui/v1/options.proto` and that the Lingui plugin supports path validation. For protoc, add `node_modules/@protovalidate-extensions/protovalidate-lingui/proto` to the import roots. For Buf, vendor the file under the module root at `protovalidate/lingui/v1/options.proto` if the workspace does not already provide it. Preserve the import path and use one copy.

Generate Protobuf-ES bindings for the options file and the application schemas. Preserve custom options in the descriptors. Run `protoc-gen-protovalidate-lingui` on the same application schemas to check mappings and generate the usual catalogs and override types. The runtime reads the options from descriptors. No routing table or TypeScript registration is needed.

## Choose the declaration

Keep operation-specific rules on the request. For a message-valued field, start paths inside that field. This example assumes an existing `User` with string fields `first_name` and `last_name`.

```proto
import "buf/validate/validate.proto";
import "protovalidate/lingui/v1/options.proto";

message UpdateUserRequest {
  User user = 1 [
    (buf.validate.field).cel = {
      id: "names"
      message: "Provide both names."
      expression: "this.first_name == '' || this.last_name != ''"
    },
    (protovalidate.lingui.v1.field).violation_path = {
      rule_id: "names"
      paths: ["first_name", "last_name"]
    }
  ];
}
```

The two issues bind to `user.firstName` and `user.lastName`. Both use the ID from `messages.user.names` when supplied, otherwise `names`. Leave unrelated rules such as `required` at their original location.

For a CEL rule already declared on the request message, place its option inside that message. Start at the request instance and use the exact CEL ID.

```proto
option (protovalidate.lingui.v1.message).violation_path = {
  rule_id: "update_user_email"
  paths: ["user.email"]
};
```

The override belongs under `$message.update_user_email`. For a rule declared on a nested message, use its original `$fields.$message` scope. Never match on the translated ID or English text.

## Preserve selected collection entries

For a repeated message, annotate the collection field and declare the rule on its items.

```proto
repeated User users = 1 [
  (buf.validate.field).repeated.items.cel = {
    id: "item_email"
    message: "Enter a valid email."
    expression: "this.email.isEmail()"
  },
  (protovalidate.lingui.v1.field).violation_path = {
    rule_id: "item_email"
    paths: ["email"]
  }
];
```

A violation at `teams[1].users[2]` becomes `["teams", 1, "users", 2, "email"]`. For message-valued maps use `(buf.validate.field).map.values.cel` and the same field option. Keep existing keys intact. Map-key violations have no separate value input.

An aggregate CEL expression such as `this.users.all(...)` supplies no failing item index. Do not invent indices or wildcards. Moving a rule onto a shared nested type changes which requests validate it. If that would change semantics, retain the aggregate error and explain the limitation.

## Diagnose incorrect placement

- Use dotted protobuf field names. Only singular messages can be intermediate segments. A collection can be the final target. For a oneof, name the member in the annotation and bind the group’s `value` in the initializer.
- Supply one mapping per declared CEL ID with unique, nonempty targets. Resolve unknown fields, duplicate targets and ambiguous field/child-message IDs at generation time.
- Check that the running app imports regenerated descriptors. A server `mapMessageViolation` result takes priority and selects message scope. Returning `undefined` lets the adapter try the annotation and then default routing.
- Verify every target and its ID through local validation and, where applicable, canonical ConnectRPC details. Include a second collection instance, an unmapped rule and a locale switch.
