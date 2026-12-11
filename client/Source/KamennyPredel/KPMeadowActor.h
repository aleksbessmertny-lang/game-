#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "KPMeadowActor.generated.h"

class UStaticMesh;

/** Рассыпает по лугу траву и цветы. Расставляет сценарий сборки сцены (Scripts/build_castle.py). */
UCLASS()
class AKPMeadowActor : public AActor
{
	GENERATED_BODY()

public:
	AKPMeadowActor();

	/** Какие кустики сажать. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	TArray<TObjectPtr<UStaticMesh>> Meshes;

	/** Сколько всего кустиков. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	int32 Count = 20000;

	/** Луг — кольцо вокруг замка: внутри квадрата со стороной 2*Inner ничего не растёт, дальше Outer тоже. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	float Inner = 1500.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	float Outer = 6000.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	float MinScale = 1.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	float MaxScale = 2.f;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	int32 Seed = 1;

	/** Кустики растут пятнами: чем больше число, тем заметнее поляны и проплешины (0 — ровно). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	float Patchiness = 0.6f;

	/** Где не сажать: точки (X, Y) и радиус в Z — дорога, поля. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	TArray<FVector> Keepouts;

	/** Если размер больше нуля, сажаем не кольцом, а ровным прямоугольником (поле): центр, размер (X, Y) и поворот. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	FVector RectCenter = FVector::ZeroVector;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	FVector RectSize = FVector::ZeroVector;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	float RectYaw = 0.f;

	/** Дальше CullEnd от камеры кустики не рисуются, между CullStart и CullEnd плавно редеют (0 — рисовать всегда). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	int32 CullStart = 0;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Meadow")
	int32 CullEnd = 0;

	/** Отбрасывать тени: для деревьев на карте. */
	UPROPERTY(EditAnywhere, Category = "Луг")
	bool bShadows = false;

	/** Размер пятен, см: чем больше, тем крупнее рощи и поляны. */
	UPROPERTY(EditAnywhere, Category = "Луг")
	float NoiseScale = 700.f;

	/** Границы посадки по X и Y (если LimitMax больше LimitMin): за ними ничего не растёт. */
	UPROPERTY(EditAnywhere, Category = "Луг")
	FVector2D LimitMin = FVector2D::ZeroVector;

	UPROPERTY(EditAnywhere, Category = "Луг")
	FVector2D LimitMax = FVector2D::ZeroVector;

	/** Пересадить всё заново по текущим настройкам. */
	UFUNCTION(BlueprintCallable, CallInEditor, Category = "Meadow")
	void Rebuild();
};
