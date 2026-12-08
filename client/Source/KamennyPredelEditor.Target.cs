using UnrealBuildTool;

public class KamennyPredelEditorTarget : TargetRules
{
	public KamennyPredelEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.Latest;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
		ExtraModuleNames.Add("KamennyPredel");
	}
}
