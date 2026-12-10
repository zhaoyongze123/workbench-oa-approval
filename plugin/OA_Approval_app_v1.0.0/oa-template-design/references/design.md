# 模型与业务边界

详细JSON Schema以 `oa.template.capabilities(includeModels=true)` 返回值为准。控件使用JSON Schema及 `x-oa.controlType`，UI使用RJSF现有已注册widgets/fields；子表是array of objects，经现有ArrayTemplate渲染，不是名为subtable的ui:field。保留ui:order、colSpan、默认值、数字精度、子表列与summaryKeys；不能把UI未知字段丢弃后声称无损。

条件编辑同时提供conditionGroup时必须与conditionFeel语义一致；conditionFeel才是执行事实源。每个condition_split恰有一个空条件默认分支；parallel_split为并行，不使用排他条件。

采购示例：所有金额经主管；amount > 5000加财务；amount > 50000再加总经理；最后抄送采购组。先搜真实主管/财务/总经理/采购组ID；在主管后串联两个条件网关，每个网关另有空默认分支。测试4999、5000、5001、50000、50001，核对预期节点分别为主管、主管、主管+财务、主管+财务、主管+财务+总经理，并另外核对抄送和结束。

表单动态联动复用 x-oa.rules、已有13种运算符、8种动作和3种隐藏值策略。隐藏值保留、提交清空、隐藏即清空不可混用；公式不能有循环依赖。人员字段只能引用真实选人控件，不能以普通字符串字段冒充。

模拟样例必须满足表单必填、类型和数值约束；多样例最多20，单样例最多100步，整批10秒。超出预算明确截断，不能按成功发布。发布的组织资源有效性会重检。
