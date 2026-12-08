using UnrealBuildTool;

public class KamennyPredel : ModuleRules
{
	public KamennyPredel(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "InputCore", "HTTP", "Json", "Slate", "SlateCore" });
	}
}
