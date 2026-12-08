#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "KPGameMode.generated.h"

/** Режим игры: без летающего игрока, на замок смотрит неподвижная камера обзора. */
UCLASS()
class AKPGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	AKPGameMode();
};
